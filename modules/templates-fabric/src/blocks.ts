import type { TemplateOutput } from 'idemods-module-api';
import { type Context, identifier, javaClass, javaPath, json, lines, translations } from './common.js';
import { blockTexture } from './textures.js';

/** Bloque sencillo o, con `action`, un bloque que hace algo con el clic derecho. */
export function block(c: Context, action: boolean): TemplateOutput {
    return blockOutput(c, action, c.mojang ? mojangBlock : yarnBlock, 'register();');
}

export type BlockCode = (c: Context, packageName: string, className: string, action: boolean) => string;

/** Recursos del bloque, iguales en todos los loaders, con el código Java que se indique. */
export function blockOutput(c: Context, action: boolean, code: BlockCode, registration: string, withSymbol = action): TemplateOutput {
    const packageName = `${c.layout.packageName}.block`;
    const className = `${c.className}Block`;
    const { resources } = c.layout;
    const assets = `${resources}/assets/${c.modId}`;
    const id = `${c.modId}:${c.elementId}`;
    const blockModel = `${c.modId}:block/${c.elementId}`;
    const messageKey = `message.${c.modId}.${c.elementId}`;
    const open = javaPath(c.layout.java, packageName, className);

    return {
        files: [
            { path: open, content: code(c, packageName, className, action) },
            { path: `${assets}/textures/block/${c.elementId}.png`, content: blockTexture(id, withSymbol) },
            { path: `${assets}/blockstates/${c.elementId}.json`, content: json({ variants: { '': { model: blockModel } } }) },
            { path: `${assets}/models/block/${c.elementId}.json`, content: json({ parent: 'minecraft:block/cube_all', textures: { all: blockModel } }) },
            // Desde 1.21.4 el aspecto del objeto se define en `items/`.
            c.since('1.21.4')
                ? { path: `${assets}/items/${c.elementId}.json`, content: json({ model: { type: 'minecraft:model', model: blockModel } }) }
                : { path: `${assets}/models/item/${c.elementId}.json`, content: json({ parent: blockModel }) },
            {
                path: `${resources}/data/${c.modId}/${c.since('1.21') ? 'loot_table' : 'loot_tables'}/blocks/${c.elementId}.json`,
                content: json({
                    type: 'minecraft:block',
                    pools: [{
                        rolls: 1,
                        entries: [{ type: 'minecraft:item', name: id }],
                        // 26.3 cambió la forma de escribir las condiciones.
                        ...(c.since('26.3')
                            ? { condition: { type: 'minecraft:survives_explosion' } }
                            : { conditions: [{ condition: 'minecraft:survives_explosion' }] })
                    }]
                })
            }
        ],
        mergeJson: [
            ...translations(c, {
                [`block.${c.modId}.${c.elementId}`]: { es: c.name, en: c.name },
                ...(action ? { [messageKey]: { es: `¡Has usado ${c.name}!`, en: `You used ${c.name}!` } } : {})
            }),
            {
                path: `${resources}/data/minecraft/tags/${c.since('1.21') ? 'block' : 'blocks'}/mineable/pickaxe.json`,
                value: { replace: false, values: [id] }
            }
        ],
        calls: [{ where: 'main', className: `${packageName}.${className}`, statement: `${className}.${registration}` }],
        open
    };
}

export function classDoc(c: Context, action: boolean): string {
    return `/**
 * ${c.name}${action ? c.t(': hace algo al pulsarlo con el clic derecho.', ': does something when right-clicked.') : '.'}
 *
 * ${c.t('Archivos que lo acompañan, en src/main/resources:', 'Files that go with it, in src/main/resources:')}
 * - assets/${c.modId}/textures/block/${c.elementId}.png: ${c.t('la textura (16x16)', 'the texture (16x16)')}
 * - assets/${c.modId}/lang/*.json: ${c.t('su nombre en cada idioma', 'its name in each language')}
 */`;
}

export function propertyComments(c: Context): string {
    return c.t(
        '\t// Propiedades: color en los mapas, dureza y resistencia a explosiones, y sonido.',
        '\t// Properties: colour on maps, hardness and blast resistance, and sound.');
}

function yarnBlock(c: Context, packageName: string, className: string, action: boolean): string {
    const keys = c.since('1.21.2');
    // Desde 1.20.5 el clic derecho sin objeto ya no recibe la mano.
    const hand = !c.since('1.20.5');
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents',
        'net.minecraft.block.AbstractBlock', 'net.minecraft.block.Block', 'net.minecraft.block.MapColor',
        'net.minecraft.item.BlockItem', 'net.minecraft.item.Item', 'net.minecraft.item.ItemGroups',
        'net.minecraft.registry.Registries', 'net.minecraft.registry.Registry',
        keys && 'net.minecraft.registry.RegistryKey', keys && 'net.minecraft.registry.RegistryKeys',
        'net.minecraft.sound.BlockSoundGroup', 'net.minecraft.util.Identifier',
        ...(action ? [
            'net.minecraft.block.BlockState', 'net.minecraft.entity.effect.StatusEffectInstance', 'net.minecraft.entity.effect.StatusEffects',
            'net.minecraft.entity.player.PlayerEntity', 'net.minecraft.sound.SoundCategory', 'net.minecraft.sound.SoundEvents',
            'net.minecraft.text.Text', 'net.minecraft.util.ActionResult', hand && 'net.minecraft.util.Hand',
            'net.minecraft.util.hit.BlockHitResult', 'net.minecraft.util.math.BlockPos', 'net.minecraft.world.World'
        ] : [])
    ], lines(
        classDoc(c, action),
        `public class ${className} extends Block {`,
        `	public static final Identifier ID = ${identifier(c)};`,
        '',
        propertyComments(c),
        `	public static final Block BLOCK = new ${className}(AbstractBlock.Settings.create()`,
        keys && '			.registryKey(RegistryKey.of(RegistryKeys.BLOCK, ID))',
        '			.mapColor(MapColor.STONE_GRAY)',
        '			.strength(1.5f, 6.0f)',
        '			.sounds(BlockSoundGroup.STONE));',
        '',
        c.t('	/** El objeto que se lleva en el inventario para colocar el bloque. */', '	/** The item carried in the inventory to place the block. */'),
        keys
            ? '	public static final Item ITEM = new BlockItem(BLOCK, new Item.Settings()\n			.registryKey(RegistryKey.of(RegistryKeys.ITEM, ID))\n			.useBlockPrefixedTranslationKey());'
            : '	public static final Item ITEM = new BlockItem(BLOCK, new Item.Settings());',
        '',
        `	public ${className}(Settings settings) {`,
        '		super(settings);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        '	public static void register() {',
        '		Registry.register(Registries.BLOCK, ID, BLOCK);',
        '		Registry.register(Registries.ITEM, ID, ITEM);',
        c.t('		// Pestaña del modo creativo donde aparece.', '		// Creative mode tab where it appears.'),
        `		ItemGroupEvents.modifyEntriesEvent(ItemGroups.${action ? 'FUNCTIONAL' : 'BUILDING_BLOCKS'}).register(entries -> entries.add(ITEM));`,
        '	}',
        action && `
	${c.t('/** Se ejecuta cuando un jugador hace clic derecho en el bloque. */', '/** Runs when a player right-clicks the block. */')}
	@Override
	${hand ? 'public' : 'protected'} ActionResult onUse(BlockState state, World world, BlockPos pos, PlayerEntity player, ${hand ? 'Hand hand, ' : ''}BlockHitResult hit) {
		${c.t('// El juego llama a este método en el cliente y en el servidor: la acción va en el servidor.', '// The game calls this on both client and server: the action belongs on the server.')}
		if (!world.isClient()) {
			${c.t('// Un mensaje sobre la barra de objetos (su texto está en los archivos lang).', '// A message above the hotbar (its text is in the lang files).')}
			player.sendMessage(Text.translatable("message.${c.modId}.${c.elementId}"), true);
			${c.t('// Velocidad durante 5 segundos (20 ticks = 1 segundo).', '// Speed for 5 seconds (20 ticks = 1 second).')}
			player.addStatusEffect(new StatusEffectInstance(StatusEffects.SPEED, 5 * 20));
			world.playSound(null, pos, SoundEvents.BLOCK_AMETHYST_BLOCK_CHIME, SoundCategory.BLOCKS, 1.0f, 1.0f);
		}
		return ActionResult.SUCCESS;
	}`,
        '}'));
}

function mojangBlock(c: Context, packageName: string, className: string, action: boolean): string {
    // 26.4 sustituyó los tipos de sonido por conjuntos registrados.
    const soundSets = c.since('26.4');
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.creativetab.v1.CreativeModeTabEvents',
        'net.minecraft.core.Registry', 'net.minecraft.core.registries.BuiltInRegistries', 'net.minecraft.core.registries.Registries',
        'net.minecraft.resources.Identifier', 'net.minecraft.resources.ResourceKey',
        'net.minecraft.world.item.BlockItem', 'net.minecraft.world.item.CreativeModeTabs', 'net.minecraft.world.item.Item',
        'net.minecraft.world.level.block.Block', soundSets ? 'net.minecraft.world.level.block.sounds.BlockSoundSets' : 'net.minecraft.world.level.block.SoundType',
        'net.minecraft.world.level.block.state.BlockBehaviour', 'net.minecraft.world.level.material.MapColor',
        ...(action ? [
            'net.minecraft.core.BlockPos', 'net.minecraft.network.chat.Component', 'net.minecraft.sounds.SoundEvents', 'net.minecraft.sounds.SoundSource',
            'net.minecraft.world.InteractionResult', 'net.minecraft.world.effect.MobEffectInstance', 'net.minecraft.world.effect.MobEffects',
            'net.minecraft.world.entity.player.Player', 'net.minecraft.world.level.Level', 'net.minecraft.world.level.block.state.BlockState',
            'net.minecraft.world.phys.BlockHitResult'
        ] : [])
    ], lines(
        classDoc(c, action),
        `public class ${className} extends Block {`,
        `	public static final Identifier ID = ${identifier(c)};`,
        '',
        propertyComments(c),
        `	public static final Block BLOCK = new ${className}(BlockBehaviour.Properties.of()`,
        '			.setId(ResourceKey.create(Registries.BLOCK, ID))',
        '			.mapColor(MapColor.STONE)',
        '			.strength(1.5f, 6.0f)',
        `			.sound(${soundSets ? 'BlockSoundSets' : 'SoundType'}.STONE));`,
        '',
        c.t('	/** El objeto que se lleva en el inventario para colocar el bloque. */', '	/** The item carried in the inventory to place the block. */'),
        '	public static final Item ITEM = new BlockItem(BLOCK, new Item.Properties()',
        '			.setId(ResourceKey.create(Registries.ITEM, ID))',
        '			.useBlockDescriptionPrefix());',
        '',
        `	public ${className}(Properties properties) {`,
        '		super(properties);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        '	public static void register() {',
        '		Registry.register(BuiltInRegistries.BLOCK, ID, BLOCK);',
        '		Registry.register(BuiltInRegistries.ITEM, ID, ITEM);',
        c.t('		// Pestaña del modo creativo donde aparece.', '		// Creative mode tab where it appears.'),
        `		CreativeModeTabEvents.modifyOutputEvent(CreativeModeTabs.${action ? 'FUNCTIONAL_BLOCKS' : 'BUILDING_BLOCKS'}).register(entries -> entries.accept(ITEM));`,
        '	}',
        action && `
	${c.t('/** Se ejecuta cuando un jugador hace clic derecho en el bloque. */', '/** Runs when a player right-clicks the block. */')}
	@Override
	protected InteractionResult useWithoutItem(BlockState state, Level level, BlockPos pos, Player player, BlockHitResult hit) {
		${c.t('// El juego llama a este método en el cliente y en el servidor: la acción va en el servidor.', '// The game calls this on both client and server: the action belongs on the server.')}
		if (!level.isClientSide()) {
			${c.t('// Un mensaje sobre la barra de objetos (su texto está en los archivos lang).', '// A message above the hotbar (its text is in the lang files).')}
			player.sendOverlayMessage(Component.translatable("message.${c.modId}.${c.elementId}"));
			${c.t('// Velocidad durante 5 segundos (20 ticks = 1 segundo).', '// Speed for 5 seconds (20 ticks = 1 second).')}
			player.addEffect(new MobEffectInstance(MobEffects.SPEED, 5 * 20));
			level.playSound(null, pos, SoundEvents.AMETHYST_BLOCK_CHIME, SoundSource.BLOCKS, 1.0f, 1.0f);
		}
		return InteractionResult.SUCCESS;
	}`,
        '}'));
}
