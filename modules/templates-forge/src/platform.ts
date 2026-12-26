import { json, lines } from 'idemods-templates-fabric/dist/src/common.js';
import type { JavaFile, Platform, Tab } from 'idemods-templates-fabric/dist/src/java.js';
import { registerDoc, tabName } from 'idemods-templates-fabric/dist/src/platform.js';
import { type FamilyContext, identifier, registration } from './common.js';

/** NeoForge y Forge: el loader avisa de cuándo registrar cada cosa. */
export function forgePlatform(c: FamilyContext): Platform {
    // Desde 1.21.2 cada cosa debe saber su propio ID al crearse.
    const keys = c.since('1.21.2');
    const key = (j: JavaFile, registry: 'BLOCK' | 'ITEM'): string => keys
        ? `\n			.setId(${j.use('resources.ResourceKey')}.create(${j.use('core.registries.Registries')}.${registry}, ID))` : '';
    const id = (j: JavaFile): string => `	public static final ${j.use('resources.Identifier')} ID = ${identifier(c)};\n`;
    const properties = (j: JavaFile): string => `new ${j.use('world.item.Item')}.Properties()`;
    const holder = (j: JavaFile, registry: string, type: string): string => {
        j.add(c.holderImport);
        return c.holder(registry, type);
    };
    const deferred = (j: JavaFile, field: string, type: string, registry: string): string =>
        `	private static final ${j.add(`${c.root}.registries.DeferredRegister`)}<${type}> ${field} = DeferredRegister.create(${j.use('core.registries.Registries')}.${registry}, "${c.modId}");`;
    const note = c.t('	// El juego registra cada cosa a su tiempo: aquí se apunta lo que hay que crear.', '	// The game registers things in its own time: this notes down what to create.');
    const parameter = (j: JavaFile): string => `${j.add(c.parameter.import)} ${c.parameter.name}`;
    const register = (j: JavaFile, className: string, fields: string[], tab: Tab): string => lines(
        registerDoc(c),
        `	public static void register(${parameter(j)}) {`,
        ...fields.map(field => `		${field}.register(${c.bus});`),
        `		${c.listen(j.add(`${c.root}.event.BuildCreativeModeTabContentsEvent`), `${className}::addToCreativeTab`)}`,
        '	}',
        '',
        c.t('	/** Pestaña del modo creativo donde aparece. */', '	/** Creative mode tab where it appears. */'),
        '	private static void addToCreativeTab(BuildCreativeModeTabContentsEvent event) {',
        `		if (event.getTabKey() == ${j.use('world.item.CreativeModeTabs')}.${tabName(c, tab)}) {`,
        '			event.accept(ITEM.get());',
        '		}',
        '	}');
    /** Eventos de la partida, que no pasan por el bus del mod. */
    const listenGame = (j: JavaFile, event: string, handler: string): string => !c.neo && c.since('1.21.6')
        ? `${event}.BUS.addListener(${handler});`
        : `${j.add(c.neo ? 'net.neoforged.neoforge.common.NeoForge' : 'net.minecraftforge.common.MinecraftForge')}.EVENT_BUS.addListener(${handler});`;

    return {
        value: field => `${field}.get()`,
        registration: where => registration(c, where),
        item: (j, className, create, tab) => lines(
            keys && id(j),
            note,
            deferred(j, 'ITEMS', j.use('world.item.Item'), 'ITEM'),
            '',
            `	public static final ${holder(j, 'Item', className)} ITEM = ITEMS.register("${c.elementId}", () -> ${create(`${properties(j)}${key(j, 'ITEM')}`)});`,
            '',
            register(j, className, ['ITEMS'], tab)),
        block: (j, className, blockProperties, tab, machine) => {
            const type = machine && `${j.use('world.level.block.entity.BlockEntityType')}<${machine.entityClass}>`;
            const createType = machine && (keys
                ? `new BlockEntityType<>(${machine.entityClass}::new, ${j.add('java.util.Set')}.of(BLOCK.get()))`
                : `BlockEntityType.Builder.of(${machine.entityClass}::new, BLOCK.get()).build(null)`);
            return lines(
                keys && id(j),
                note,
                deferred(j, 'BLOCKS', j.use('world.level.block.Block'), 'BLOCK'),
                deferred(j, 'ITEMS', j.use('world.item.Item'), 'ITEM'),
                machine ? deferred(j, 'TYPES', 'BlockEntityType<?>', 'BLOCK_ENTITY_TYPE') : false,
                '',
                c.t('	// Propiedades: dureza y resistencia a explosiones.', '	// Properties: hardness and blast resistance.'),
                `	public static final ${holder(j, 'Block', className)} BLOCK = BLOCKS.register("${c.elementId}", () -> new ${className}(${j.use('world.level.block.state.BlockBehaviour')}.Properties.of()${key(j, 'BLOCK')}${blockProperties}));`,
                `	public static final ${holder(j, 'Item', j.use('world.item.BlockItem'))} ITEM = ITEMS.register("${c.elementId}", () -> new BlockItem(BLOCK.get(), ${properties(j)}${key(j, 'ITEM')}${keys ? '\n			.useBlockDescriptionPrefix()' : ''}));`,
                machine ? `	public static final ${holder(j, 'BlockEntityType<?>', type!)} TYPE = TYPES.register("${c.elementId}", () -> ${createType});` : false,
                '',
                register(j, className, machine ? ['BLOCKS', 'ITEMS', 'TYPES'] : ['BLOCKS', 'ITEMS'], tab));
        },
        blockBroken: (j, className) => {
            const own = c.neo && c.since('26.1');
            const event = own ? j.add('net.neoforged.neoforge.event.level.block.BreakBlockEvent') : `${j.add(`${c.root}.event.level.BlockEvent`)}.BreakEvent`;
            return lines(
                registerDoc(c),
                `	public static void register(${parameter(j)}) {`,
                `		${listenGame(j, event, `${className}::onBreakEvent`)}`,
                '	}',
                '',
                `	private static void onBreakEvent(${event} event) {`,
                `		if (event.getLevel() instanceof ${j.use('world.level.Level')} level) {`,
                '			onBlockBroken(level, event.getPlayer(), event.getPos(), event.getState());',
                '		}',
                '	}');
        },
        hud: (j, className) => {
            // Forge cambió el evento de dibujo por una lista de capas.
            const layers = !c.neo && c.since('1.20.5');
            const event = layers ? j.add('net.minecraftforge.client.event.AddGuiOverlayLayersEvent')
                : `${j.add(`${c.root}.client.event.${c.neo && c.since('26.4') ? 'RenderHudEvent' : 'RenderGuiEvent'}`)}.Post`;
            return lines(
                registerDoc(c, 'client'),
                `	public static void register(${parameter(j)}) {`,
                `		${layers ? c.listen(event, `${className}::addLayer`) : listenGame(j, event, `${className}::onRender`)}`,
                '	}',
                '',
                layers
                    ? `	private static void addLayer(${event} event) {\n		event.getLayeredDraw().add(${j.use('resources.Identifier') && identifier(c)}, (graphics, time) -> draw(graphics));\n	}`
                    : `	private static void onRender(${event} event) {\n		draw(event.getGuiGraphics());\n	}`);
        },
        ore: {
            statement: '',
            method: () => '',
            files: () => {
                const name = c.neo ? 'neoforge' : 'forge';
                return [{
                    path: `${c.layout.resources}/data/${c.modId}/${name}/biome_modifier/${c.elementId}.json`,
                    content: json({
                        type: `${name}:add_features`, biomes: '#minecraft:is_overworld', features: `${c.modId}:${c.elementId}`, step: 'underground_ores'
                    })
                }];
            }
        },
        mixins: config => ({
            mergeJson: [],
            appendText: [c.neo
                ? {
                    path: `${c.layout.resources}/META-INF/${c.since('1.20.5') ? 'neoforge.mods.toml' : 'mods.toml'}`, marker: config,
                    text: `[[mixins]]\nconfig="${config}"`
                }
                : {
                    path: 'build.gradle', marker: config,
                    text: `${c.t('// Mixins: se declaran al ejecutar y dentro del .jar.', '// Mixins: declared both when running and inside the .jar.')}
minecraft.runs.configureEach {
	args '--mixin.config', '${config}'
}
tasks.named('jar', Jar) {
	manifest.attributes 'MixinConfigs': '${config}'
}`
                }]
        })
    };
}

/** Antes de 1.20.6 Forge traduce los nombres del juego al compilar y un mixin dejaría de encontrar su método. */
export function supportsMixins(loader: string | undefined, since: (minimum: string) => boolean): boolean {
    return loader !== 'forge' || since('1.20.6');
}
