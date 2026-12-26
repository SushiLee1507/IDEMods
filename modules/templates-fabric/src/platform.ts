import { type Context, identifier, lines } from './common.js';
import type { JavaFile, MachineType, Platform, Tab } from './java.js';

const TABS: Record<Tab, [yarn: string, mojang: string]> = {
    building: ['BUILDING_BLOCKS', 'BUILDING_BLOCKS'],
    natural: ['NATURAL', 'NATURAL_BLOCKS'],
    functional: ['FUNCTIONAL', 'FUNCTIONAL_BLOCKS'],
    tools: ['TOOLS', 'TOOLS_AND_UTILITIES'],
    combat: ['COMBAT', 'COMBAT'],
    food: ['FOOD_AND_DRINK', 'FOOD_AND_DRINKS'],
    ingredients: ['INGREDIENTS', 'INGREDIENTS']
};

export function tabName(c: Context, tab: Tab): string {
    return TABS[tab][c.mojang ? 1 : 0];
}

export function registerDoc(c: Context, where: 'main' | 'client' = 'main'): string {
    return where === 'main'
        ? c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */')
        : c.t('	/** Lo llama la clase de cliente del mod al arrancar. */', '	/** Called by the client class of the mod on startup. */');
}

/** Fabric y Quilt. */
export function fabricPlatform(c: Context): Platform {
    // Desde 1.21.2 cada cosa debe saber su propio ID al crearse.
    const keys = c.since('1.21.2');
    const key = (j: JavaFile, registry: 'BLOCK' | 'ITEM'): string => keys
        ? `\n			.${j.pick('registryKey', 'setId')}(${j.use('resources.ResourceKey')}.${j.pick('of', 'create')}(${j.use('core.registries.Registries')}.${registry}, ID))` : '';
    const id = (j: JavaFile): string => `	public static final ${j.use('resources.Identifier')} ID = ${identifier(c)};`;
    const properties = (j: JavaFile): string => `new ${j.use('world.item.Item')}.${j.pick('Settings', 'Properties')}()`;
    const toTab = (j: JavaFile, tab: Tab): string => lines(
        c.t('		// Pestaña del modo creativo donde aparece.', '		// Creative mode tab where it appears.'),
        c.mojang
            ? `		${j.add('net.fabricmc.fabric.api.creativetab.v1.CreativeModeTabEvents')}.modifyOutputEvent(${j.use('world.item.CreativeModeTabs')}.${tabName(c, tab)}).register(entries -> entries.accept(ITEM));`
            : `		${j.add('net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents')}.modifyEntriesEvent(${j.use('world.item.CreativeModeTabs')}.${tabName(c, tab)}).register(entries -> entries.add(ITEM));`);
    const register = (j: JavaFile, registry: string, field: string): string =>
        `		${j.use('core.Registry')}.register(${j.use('core.registries.BuiltInRegistries')}.${registry}, ID, ${field});`;

    return {
        value: field => field,
        registration: () => 'register();',
        item: (j, _className, create, tab) => lines(
            id(j),
            `	public static final ${j.use('world.item.Item')} ITEM = ${create(`${properties(j)}${key(j, 'ITEM')}`)};`,
            '',
            registerDoc(c),
            '	public static void register() {',
            register(j, 'ITEM', 'ITEM'),
            toTab(j, tab),
            '	}'),
        block: (j, className, blockProperties, tab, machine) => lines(
            id(j),
            '',
            c.t('	// Propiedades: dureza y resistencia a explosiones.', '	// Properties: hardness and blast resistance.'),
            `	public static final ${j.use('world.level.block.Block')} BLOCK = new ${className}(${j.use('world.level.block.state.BlockBehaviour')}.${j.pick('Settings.create', 'Properties.of')}()${key(j, 'BLOCK')}${blockProperties});`,
            `	public static final ${j.use('world.item.Item')} ITEM = new ${j.use('world.item.BlockItem')}(BLOCK, ${properties(j)}${key(j, 'ITEM')}${keys ? `\n			.${j.pick('useBlockPrefixedTranslationKey', 'useBlockDescriptionPrefix')}()` : ''});`,
            machine ? machineType(j, machine) : false,
            '',
            registerDoc(c),
            '	public static void register() {',
            register(j, 'BLOCK', 'BLOCK'),
            register(j, 'ITEM', 'ITEM'),
            machine ? register(j, 'BLOCK_ENTITY_TYPE', 'TYPE') : false,
            toTab(j, tab),
            '	}'),
        blockBroken: j => lines(
            registerDoc(c),
            '	public static void register() {',
            `		${j.add('net.fabricmc.fabric.api.event.player.PlayerBlockBreakEvents')}.AFTER.register((level, player, pos, state, blockEntity) -> onBlockBroken(level, player, pos, state));`,
            '	}'),
        hud: j => {
            const elements = c.since('1.21.6');
            return lines(
                registerDoc(c, 'client'),
                '	public static void register() {',
                elements
                    ? `		${j.add('net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry')}.addLast(${j.use('resources.Identifier') && identifier(c)}, ${c.since('26.4') ? 'graphics' : '(graphics, time)'} -> draw(graphics));`
                    : `		${j.add('net.fabricmc.fabric.api.client.rendering.v1.HudRenderCallback')}.EVENT.register((graphics, time) -> draw(graphics));`,
                '	}');
        },
        ore: {
            files: () => [],
            statement: '		addToWorld();\n',
            method: j => lines(
                c.t('	/** Hace que aparezca en el mundo normal. Cuánto y a qué altura se decide en los archivos worldgen. */', '	/** Makes it appear in the overworld. How much and at what height is set in the worldgen files. */'),
                '	private static void addToWorld() {',
                `		${j.add('net.fabricmc.fabric.api.biome.v1.BiomeModifications')}.addFeature(${j.add('net.fabricmc.fabric.api.biome.v1.BiomeSelectors')}.tag(${j.use('tags.BiomeTags')}.IS_OVERWORLD),`,
                `				${j.use('world.level.levelgen.GenerationStep')}.${j.pick('Feature', 'Decoration')}.UNDERGROUND_ORES, ${j.use('resources.ResourceKey')}.${j.pick('of', 'create')}(${j.use('core.registries.Registries')}.PLACED_FEATURE, ID));`,
                '	}')
        },
        mixins: config => ({
            mergeJson: [c.loader === 'quilt'
                ? { path: `${c.layout.resources}/quilt.mod.json`, value: { mixin: [config] } }
                : { path: `${c.layout.resources}/fabric.mod.json`, value: { mixins: [config] } }]
        })
    };
}

function machineType(j: JavaFile, machine: MachineType): string {
    return `	public static final ${j.use('world.level.block.entity.BlockEntityType')}<${machine.entityClass}> TYPE = ${j.add('net.fabricmc.fabric.api.object.builder.v1.block.entity.FabricBlockEntityTypeBuilder')}
			.create(${machine.entityClass}::new, BLOCK).build();`;
}
