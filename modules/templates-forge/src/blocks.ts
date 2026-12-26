import type { TemplateOutput } from 'idemods-module-api';
import { blockOutput, classDoc, propertyComments } from 'idemods-templates-fabric/dist/src/blocks.js';
import { javaClass, lines } from 'idemods-templates-fabric/dist/src/common.js';
import { type FamilyContext, identifier, registration } from './common.js';

/** Bloque sencillo o, con `action`, un bloque que hace algo con el clic derecho. */
export function block(c: FamilyContext, action: boolean): TemplateOutput {
    return blockOutput(c, action, (_, packageName, className) => blockClass(c, packageName, className, action), registration(c, 'main'));
}

function blockClass(c: FamilyContext, packageName: string, className: string, action: boolean): string {
    const keys = c.since('1.21.2');
    const soundSets = c.since('26.4');
    // Desde 1.20.5 el clic derecho sin objeto ya no recibe la mano.
    const hand = !c.since('1.20.5');
    const message = `Component.translatable("message.${c.modId}.${c.elementId}")`;
    const tab = action ? 'FUNCTIONAL_BLOCKS' : 'BUILDING_BLOCKS';
    return javaClass(packageName, [
        c.parameter.import, `${c.root}.event.BuildCreativeModeTabContentsEvent`, `${c.root}.registries.DeferredRegister`, c.holderImport,
        'net.minecraft.core.registries.Registries',
        keys && `net.minecraft.resources.${c.idType}`, keys && 'net.minecraft.resources.ResourceKey',
        'net.minecraft.world.item.BlockItem', 'net.minecraft.world.item.CreativeModeTabs', 'net.minecraft.world.item.Item',
        'net.minecraft.world.level.block.Block', soundSets ? 'net.minecraft.world.level.block.sounds.BlockSoundSets' : 'net.minecraft.world.level.block.SoundType',
        'net.minecraft.world.level.block.state.BlockBehaviour', 'net.minecraft.world.level.material.MapColor',
        ...(action ? [
            'net.minecraft.core.BlockPos', 'net.minecraft.network.chat.Component', 'net.minecraft.sounds.SoundEvents', 'net.minecraft.sounds.SoundSource',
            hand && 'net.minecraft.world.InteractionHand', 'net.minecraft.world.InteractionResult', 'net.minecraft.world.effect.MobEffectInstance',
            'net.minecraft.world.effect.MobEffects', 'net.minecraft.world.entity.player.Player', 'net.minecraft.world.level.Level',
            'net.minecraft.world.level.block.state.BlockState', 'net.minecraft.world.phys.BlockHitResult'
        ] : [])
    ], lines(
        classDoc(c, action),
        `public class ${className} extends Block {`,
        keys && `	public static final ${c.idType} ID = ${identifier(c)};\n`,
        c.t('	// El juego registra cada cosa a su tiempo: aquí se apunta lo que hay que crear.', '	// The game registers things in its own time: this notes down what to create.'),
        `	private static final DeferredRegister<Block> BLOCKS = DeferredRegister.create(Registries.BLOCK, "${c.modId}");`,
        `	private static final DeferredRegister<Item> ITEMS = DeferredRegister.create(Registries.ITEM, "${c.modId}");`,
        '',
        propertyComments(c),
        `	public static final ${c.holder('Block', className)} BLOCK = BLOCKS.register("${c.elementId}", () -> new ${className}(BlockBehaviour.Properties.of()`,
        keys && '			.setId(ResourceKey.create(Registries.BLOCK, ID))',
        '			.mapColor(MapColor.STONE)',
        '			.strength(1.5f, 6.0f)',
        `			.sound(${soundSets ? 'BlockSoundSets' : 'SoundType'}.STONE)));`,
        '',
        c.t('	/** El objeto que se lleva en el inventario para colocar el bloque. */', '	/** The item carried in the inventory to place the block. */'),
        `	public static final ${c.holder('Item', 'BlockItem')} ITEM = ITEMS.register("${c.elementId}", () -> new BlockItem(BLOCK.get(), new Item.Properties()${keys
            ? '\n			.setId(ResourceKey.create(Registries.ITEM, ID))\n			.useBlockDescriptionPrefix()' : ''}));`,
        '',
        `	public ${className}(Properties properties) {`,
        '		super(properties);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        `	public static void register(${c.parameter.type} ${c.parameter.name}) {`,
        `		BLOCKS.register(${c.bus});`,
        `		ITEMS.register(${c.bus});`,
        `		${c.listen('BuildCreativeModeTabContentsEvent', `${className}::addToCreativeTab`)}`,
        '	}',
        '',
        c.t('	/** Pestaña del modo creativo donde aparece. */', '	/** Creative mode tab where it appears. */'),
        '	private static void addToCreativeTab(BuildCreativeModeTabContentsEvent event) {',
        `		if (event.getTabKey() == CreativeModeTabs.${tab}) {`,
        '			event.accept(ITEM.get());',
        '		}',
        '	}',
        action && `
	${c.t('/** Se ejecuta cuando un jugador hace clic derecho en el bloque. */', '/** Runs when a player right-clicks the block. */')}
	@Override
	${hand ? 'public InteractionResult use' : 'protected InteractionResult useWithoutItem'}(BlockState state, Level level, BlockPos pos, Player player, ${hand ? 'InteractionHand hand, ' : ''}BlockHitResult hit) {
		${c.t('// El juego llama a este método en el cliente y en el servidor: la acción va en el servidor.', '// The game calls this on both client and server: the action belongs on the server.')}
		if (!level.isClientSide()) {
			${c.t('// Un mensaje sobre la barra de objetos (su texto está en los archivos lang).', '// A message above the hotbar (its text is in the lang files).')}
			${c.since('26.1') ? `player.sendOverlayMessage(${message});` : `player.displayClientMessage(${message}, true);`}
			${c.t('// Velocidad durante 5 segundos (20 ticks = 1 segundo).', '// Speed for 5 seconds (20 ticks = 1 second).')}
			player.addEffect(new MobEffectInstance(MobEffects.${c.since('1.21.5') ? 'SPEED' : 'MOVEMENT_SPEED'}, 5 * 20));
			level.playSound(null, pos, SoundEvents.AMETHYST_BLOCK_CHIME, SoundSource.BLOCKS, 1.0f, 1.0f);
		}
		return InteractionResult.SUCCESS;
	}`,
        '}'));
}
