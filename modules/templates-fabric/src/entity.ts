import type { TemplateOutput } from 'idemods-module-api';
import { type Context, identifier, javaClass, javaPath, json, lines, translations } from './common.js';
import { eggColors, entityTexture, spawnEggTexture } from './textures.js';

/** Criatura pacífica de cuatro patas con modelo, textura y huevo propios. */
export function entity(c: Context): TemplateOutput {
    return entityOutput(c, c.mojang
        ? { entity: mojangEntity, model: mojangModel, renderer: mojangRenderer }
        : { entity: yarnEntity, model: yarnModel, renderer: yarnRenderer }, () => 'register();');
}

export interface EntityCode {
    entity(c: Context, packageName: string, names: Names): string;
    model(c: Context, packageName: string, entityPackage: string, names: Names): string;
    renderer(c: Context, packageName: string, entityPackage: string, names: Names): string;
}

/** Recursos de la entidad, iguales en todos los loaders, con el código Java que se indique. */
export function entityOutput(c: Context, code: EntityCode, registration: (where: 'main' | 'client') => string): TemplateOutput {
    const packageName = `${c.layout.packageName}.entity`;
    // En proyectos con código de cliente separado, el paquete también lleva `client`.
    const clientPackage = `${c.layout.packageName}.client.entity`;
    const { resources } = c.layout;
    const assets = `${resources}/assets/${c.modId}`;
    const id = `${c.modId}:${c.elementId}`;
    const egg = `${c.elementId}_spawn_egg`;
    const names = { entity: `${c.className}Entity`, model: `${c.className}EntityModel`, renderer: `${c.className}EntityRenderer` };
    const open = javaPath(c.layout.java, packageName, names.entity);
    const ownEggTexture = c.since('1.21.4');
    const eggModel = `${c.modId}:item/${egg}`;

    return {
        files: [
            { path: open, content: code.entity(c, packageName, names) },
            {
                path: javaPath(c.layout.clientJava, clientPackage, names.model),
                content: code.model(c, clientPackage, packageName, names)
            },
            {
                path: javaPath(c.layout.clientJava, clientPackage, names.renderer),
                content: code.renderer(c, clientPackage, packageName, names)
            },
            { path: `${assets}/textures/entity/${c.elementId}.png`, content: entityTexture(id) },
            {
                path: `${assets}/models/item/${egg}.json`,
                content: json(ownEggTexture
                    ? { parent: 'minecraft:item/generated', textures: { layer0: eggModel } }
                    : { parent: 'minecraft:item/template_spawn_egg' })
            },
            ...(ownEggTexture ? [
                { path: `${assets}/textures/item/${egg}.png`, content: spawnEggTexture(id) },
                { path: `${assets}/items/${egg}.json`, content: json({ model: { type: 'minecraft:model', model: eggModel } }) }
            ] : [])
        ],
        mergeJson: translations(c, {
            [`entity.${c.modId}.${c.elementId}`]: { es: c.name, en: c.name },
            [`item.${c.modId}.${egg}`]: { es: `Huevo generador de ${c.name}`, en: `${c.name} Spawn Egg` }
        }),
        calls: [
            { where: 'main', className: `${packageName}.${names.entity}`, statement: `${names.entity}.${registration('main')}` },
            { where: 'client', className: `${clientPackage}.${names.renderer}`, statement: `${names.renderer}.${registration('client')}` }
        ],
        open
    };
}

export interface Names { entity: string; model: string; renderer: string }

export function entityDoc(c: Context, names: Names): string {
    return `/**
 * ${c.name}: ${c.t('criatura pacífica que pasea, mira a los jugadores y huye si la golpean.', 'peaceful creature that wanders, looks at players and flees when hit.')}
 *
 * ${c.t('Su aspecto está en el código de cliente:', 'Its looks are in the client code:')}
 * - ${names.model}: ${c.t('la forma y la animación', 'shape and animation')}
 * - ${names.renderer}: ${c.t('qué textura usa', 'which texture it uses')}
 * - assets/${c.modId}/textures/entity/${c.elementId}.png: ${c.t('la textura (64x64)', 'the texture (64x64)')}
 */`;
}

function yarnEntity(c: Context, packageName: string, names: Names): string {
    const keys = c.since('1.21.2');
    // El constructor de Minecraft avisa de un error inofensivo en el registro antes de 1.20.5;
    // el de Fabric, no.
    const builder = c.since('1.20.5');
    const attribute = keys ? '' : 'GENERIC_';
    const [first, second] = eggColors(`${c.modId}:${c.elementId}`);
    const settings = keys ? 'new Item.Settings()\n			.registryKey(RegistryKey.of(RegistryKeys.ITEM, EGG_ID))' : 'new Item.Settings()';
    const egg = c.since('1.21.9')
        ? `new SpawnEggItem(${settings}\n			.spawnEgg(TYPE))`
        : c.since('1.21.4') ? `new SpawnEggItem(TYPE, ${settings})` : `new SpawnEggItem(TYPE, ${first}, ${second}, ${settings})`;
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents', 'net.fabricmc.fabric.api.object.builder.v1.entity.FabricDefaultAttributeRegistry',
        !builder && 'net.fabricmc.fabric.api.object.builder.v1.entity.FabricEntityTypeBuilder', !builder && 'net.minecraft.entity.EntityDimensions',
        'net.minecraft.entity.EntityType', 'net.minecraft.entity.SpawnGroup',
        'net.minecraft.entity.ai.goal.EscapeDangerGoal', 'net.minecraft.entity.ai.goal.LookAroundGoal', 'net.minecraft.entity.ai.goal.LookAtEntityGoal',
        'net.minecraft.entity.ai.goal.SwimGoal', 'net.minecraft.entity.ai.goal.WanderAroundFarGoal',
        'net.minecraft.entity.attribute.DefaultAttributeContainer', 'net.minecraft.entity.attribute.EntityAttributes',
        'net.minecraft.entity.mob.MobEntity', 'net.minecraft.entity.mob.PathAwareEntity', 'net.minecraft.entity.player.PlayerEntity',
        'net.minecraft.item.Item', 'net.minecraft.item.ItemGroups', 'net.minecraft.item.SpawnEggItem',
        'net.minecraft.registry.Registries', 'net.minecraft.registry.Registry',
        keys && 'net.minecraft.registry.RegistryKey', keys && 'net.minecraft.registry.RegistryKeys',
        'net.minecraft.util.Identifier', 'net.minecraft.world.World'
    ], lines(
        entityDoc(c, names),
        `public class ${names.entity} extends PathAwareEntity {`,
        `	public static final Identifier ID = ${identifier(c)};`,
        `	public static final Identifier EGG_ID = ${identifier({ ...c, elementId: `${c.elementId}_spawn_egg` })};`,
        '',
        `	public static final EntityType<${names.entity}> TYPE = ${builder ? 'EntityType.Builder' : 'FabricEntityTypeBuilder'}`,
        `			.create(${builder ? `${names.entity}::new, SpawnGroup.CREATURE` : `SpawnGroup.CREATURE, ${names.entity}::new`})`,
        c.t('			// Ancho y alto, en bloques.', '			// Width and height, in blocks.'),
        `			.dimensions(${builder ? '0.7f, 1.0f' : 'EntityDimensions.fixed(0.7f, 1.0f)'})`,
        `			.build(${keys ? 'RegistryKey.of(RegistryKeys.ENTITY_TYPE, ID)' : ''});`,
        '',
        `	public static final Item SPAWN_EGG = ${egg};`,
        '',
        `	public ${names.entity}(EntityType<? extends ${names.entity}> type, World world) {`,
        '		super(type, world);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        '	public static void register() {',
        '		Registry.register(Registries.ENTITY_TYPE, ID, TYPE);',
        '		Registry.register(Registries.ITEM, EGG_ID, SPAWN_EGG);',
        '		FabricDefaultAttributeRegistry.register(TYPE, createAttributes());',
        '		ItemGroupEvents.modifyEntriesEvent(ItemGroups.SPAWN_EGGS).register(entries -> entries.add(SPAWN_EGG));',
        '	}',
        '',
        c.t('	/** Vida (2 puntos = 1 corazón) y velocidad. */', '	/** Health (2 points = 1 heart) and speed. */'),
        '	public static DefaultAttributeContainer.Builder createAttributes() {',
        '		return MobEntity.createMobAttributes()',
        `				.add(EntityAttributes.${attribute}MAX_HEALTH, 10.0)`,
        `				.add(EntityAttributes.${attribute}MOVEMENT_SPEED, 0.25);`,
        '	}',
        '',
        c.t('	/** Comportamiento: cuanto menor es el número, más prioridad tiene. */', '	/** Behaviour: the lower the number, the higher the priority. */'),
        '	@Override',
        '	protected void initGoals() {',
        '		goalSelector.add(0, new SwimGoal(this));',
        '		goalSelector.add(1, new EscapeDangerGoal(this, 1.5));',
        '		goalSelector.add(2, new WanderAroundFarGoal(this, 1.0));',
        '		goalSelector.add(3, new LookAtEntityGoal(this, PlayerEntity.class, 6.0f));',
        '		goalSelector.add(4, new LookAroundGoal(this));',
        '	}',
        '}'));
}

function mojangEntity(c: Context, packageName: string, names: Names): string {
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.creativetab.v1.CreativeModeTabEvents', 'net.fabricmc.fabric.api.object.builder.v1.entity.FabricDefaultAttributeRegistry',
        'net.minecraft.core.Registry', 'net.minecraft.core.registries.BuiltInRegistries', 'net.minecraft.core.registries.Registries',
        'net.minecraft.resources.Identifier', 'net.minecraft.resources.ResourceKey',
        'net.minecraft.world.entity.EntityType', 'net.minecraft.world.entity.Mob', 'net.minecraft.world.entity.MobCategory', 'net.minecraft.world.entity.PathfinderMob',
        'net.minecraft.world.entity.ai.attributes.AttributeSupplier', 'net.minecraft.world.entity.ai.attributes.Attributes',
        'net.minecraft.world.entity.ai.goal.FloatGoal', 'net.minecraft.world.entity.ai.goal.LookAtPlayerGoal', 'net.minecraft.world.entity.ai.goal.PanicGoal',
        'net.minecraft.world.entity.ai.goal.RandomLookAroundGoal', 'net.minecraft.world.entity.ai.goal.WaterAvoidingRandomStrollGoal',
        'net.minecraft.world.entity.player.Player', 'net.minecraft.world.item.CreativeModeTabs', 'net.minecraft.world.item.Item',
        'net.minecraft.world.item.SpawnEggItem', 'net.minecraft.world.level.Level'
    ], lines(
        entityDoc(c, names),
        `public class ${names.entity} extends PathfinderMob {`,
        `	public static final Identifier ID = ${identifier(c)};`,
        `	public static final Identifier EGG_ID = ${identifier({ ...c, elementId: `${c.elementId}_spawn_egg` })};`,
        '',
        `	public static final EntityType<${names.entity}> TYPE = EntityType.Builder`,
        `			.of(${names.entity}::new, MobCategory.CREATURE)`,
        c.t('			// Ancho y alto, en bloques.', '			// Width and height, in blocks.'),
        '			.sized(0.7f, 1.0f)',
        '			.build(ResourceKey.create(Registries.ENTITY_TYPE, ID));',
        '',
        '	public static final Item SPAWN_EGG = new SpawnEggItem(new Item.Properties()',
        '			.setId(ResourceKey.create(Registries.ITEM, EGG_ID))',
        `			.${c.since('26.4') ? 'spawns' : 'spawnEgg'}(TYPE));`,
        '',
        `	public ${names.entity}(EntityType<? extends ${names.entity}> type, Level level) {`,
        '		super(type, level);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        '	public static void register() {',
        '		Registry.register(BuiltInRegistries.ENTITY_TYPE, ID, TYPE);',
        '		Registry.register(BuiltInRegistries.ITEM, EGG_ID, SPAWN_EGG);',
        '		FabricDefaultAttributeRegistry.register(TYPE, createAttributes());',
        '		CreativeModeTabEvents.modifyOutputEvent(CreativeModeTabs.SPAWN_EGGS).register(entries -> entries.accept(SPAWN_EGG));',
        '	}',
        '',
        c.t('	/** Vida (2 puntos = 1 corazón) y velocidad. */', '	/** Health (2 points = 1 heart) and speed. */'),
        '	public static AttributeSupplier.Builder createAttributes() {',
        '		return Mob.createMobAttributes()',
        '				.add(Attributes.MAX_HEALTH, 10.0)',
        '				.add(Attributes.MOVEMENT_SPEED, 0.25);',
        '	}',
        '',
        c.t('	/** Comportamiento: cuanto menor es el número, más prioridad tiene. */', '	/** Behaviour: the lower the number, the higher the priority. */'),
        '	@Override',
        '	protected void registerGoals() {',
        '		goalSelector.addGoal(0, new FloatGoal(this));',
        '		goalSelector.addGoal(1, new PanicGoal(this, 1.5));',
        '		goalSelector.addGoal(2, new WaterAvoidingRandomStrollGoal(this, 1.0));',
        '		goalSelector.addGoal(3, new LookAtPlayerGoal(this, Player.class, 6.0f));',
        '		goalSelector.addGoal(4, new RandomLookAroundGoal(this));',
        '	}',
        '}'));
}

const LEGS: Array<[string, string, string, number, number]> = [
    ['right_hind_leg', 'rightHindLeg', '', -2.5, 4], ['left_hind_leg', 'leftHindLeg', '', 2.5, 4],
    ['right_front_leg', 'rightFrontLeg', '', -2.5, -3], ['left_front_leg', 'leftFrontLeg', '', 2.5, -3]
];

export function modelDoc(c: Context): string {
    return `/**
 * ${c.t('Forma de la entidad, hecha con cajas. Las medidas son píxeles (16 = un bloque) y el', 'Shape of the entity, made of boxes. Sizes are pixels (16 = one block) and the')}
 * ${c.t('eje Y va hacia abajo: el suelo está en 24.', 'Y axis points down: the ground is at 24.')}
 */`;
}

/** Las cajas del modelo: iguales con nombres de Yarn y de Mojang, salvo los métodos. */
export function boxes(c: Context, add: string, builder: string, uv: string, box: string, pose: string): string {
    const part = (name: string, u: number, v: number, cube: string, at: string): string =>
        `		root.${add}("${name}", ${builder}.create().${uv}(${u}, ${v}).${box}(${cube}), ${pose}(${at}));`;
    return lines(
        c.t('		// uv/texOffs: esquina de la textura donde empieza cada caja.', '		// uv/texOffs: corner of the texture where each box starts.'),
        part('head', 0, 0, '-4.0f, -6.0f, -7.0f, 8.0f, 8.0f, 8.0f', '0.0f, 12.0f, -4.0f'),
        part('body', 0, 16, '-4.0f, 0.0f, -5.0f, 8.0f, 6.0f, 10.0f', '0.0f, 12.0f, 0.0f'),
        ...LEGS.map(([name, , , x, z]) => part(name, 40, 16, '-1.5f, 0.0f, -1.5f, 3.0f, 6.0f, 3.0f', `${x.toFixed(1)}f, 18.0f, ${z.toFixed(1)}f`)));
}

export function fields(root: string, get: string): { declare: string; assign: string } {
    return {
        declare: ['head', ...LEGS.map(l => l[1])].map(f => `	private final ModelPart ${f};`).join('\n'),
        assign: [['head', 'head'], ...LEGS.map(l => [l[1], l[0]])].map(([f, name]) => `		this.${f} = ${root}.${get}("${name}");`).join('\n')
    };
}

export function animation(c: Context, math: string, rot: [string, string], values: { yaw: string; pitch: string; time: string; amount: string }): string {
    const swing = (leg: string, sign: string): string => `		${leg}.${rot[0]} = ${sign}swing;`;
    return lines(
        c.t('		// La cabeza sigue la mirada (los ángulos se dan en radianes).', '		// The head follows the look direction (angles are in radians).'),
        `		head.${rot[1]} = ${values.yaw} * ((float) Math.PI / 180);`,
        `		head.${rot[0]} = ${values.pitch} * ((float) Math.PI / 180);`,
        c.t('		// Las patas se mueven en diagonal, como al caminar.', '		// The legs move diagonally, as when walking.'),
        `		float swing = ${math}.cos(${values.time} * 0.6662f) * 1.4f * ${values.amount};`,
        swing('rightHindLeg', ''), swing('leftFrontLeg', ''), swing('leftHindLeg', '-'), swing('rightFrontLeg', '-'));
}

function yarnModel(c: Context, packageName: string, entityPackage: string, names: Names): string {
    const states = c.since('1.21.2');
    const { declare, assign } = fields('root', 'getChild');
    const base = states ? 'EntityModel<LivingEntityRenderState>' : `SinglePartEntityModel<${names.entity}>`;
    return javaClass(packageName, [
        'net.minecraft.client.model.Dilation', 'net.minecraft.client.model.ModelData', 'net.minecraft.client.model.ModelPart',
        'net.minecraft.client.model.ModelPartBuilder', 'net.minecraft.client.model.ModelPartData', 'net.minecraft.client.model.ModelTransform',
        'net.minecraft.client.model.TexturedModelData', 'net.minecraft.util.math.MathHelper',
        states ? 'net.minecraft.client.render.entity.model.EntityModel' : 'net.minecraft.client.render.entity.model.SinglePartEntityModel',
        states ? 'net.minecraft.client.render.entity.state.LivingEntityRenderState' : `${entityPackage}.${names.entity}`
    ].filter(i => !i.endsWith('Dilation')), lines(
        modelDoc(c),
        `public class ${names.model} extends ${base} {`,
        !states && '	private final ModelPart root;',
        declare,
        '',
        `	public ${names.model}(ModelPart root) {`,
        states ? '		super(root);' : '		this.root = root;',
        assign,
        '	}',
        '',
        '	public static TexturedModelData getTexturedModelData() {',
        '		ModelData model = new ModelData();',
        '		ModelPartData root = model.getRoot();',
        boxes(c, 'addChild', 'ModelPartBuilder', 'uv', 'cuboid', `ModelTransform.${c.since('1.21.5') ? 'origin' : 'pivot'}`),
        '		return TexturedModelData.of(model, 64, 64);',
        '	}',
        '',
        !states && '	@Override\n	public ModelPart getPart() {\n		return root;\n	}\n',
        '	@Override',
        states
            ? '	public void setAngles(LivingEntityRenderState state) {\n		super.setAngles(state);'
            : `	public void setAngles(${names.entity} entity, float limbAngle, float limbDistance, float animationProgress, float headYaw, float headPitch) {`,
        animation(c, 'MathHelper', ['pitch', 'yaw'], states
            ? {
                yaw: c.since('1.21.5') ? 'state.relativeHeadYaw' : 'state.yawDegrees', pitch: 'state.pitch',
                time: c.since('1.21.5') ? 'state.limbSwingAnimationProgress' : 'state.limbFrequency',
                amount: c.since('1.21.5') ? 'state.limbSwingAmplitude' : 'state.limbAmplitudeMultiplier'
            }
            : { yaw: 'headYaw', pitch: 'headPitch', time: 'limbAngle', amount: 'limbDistance' }),
        '	}',
        '}'));
}

export function mojangModel(c: Context, packageName: string, _entityPackage: string, names: Names): string {
    const { declare, assign } = fields('root', 'getChild');
    return javaClass(packageName, [
        'net.minecraft.client.model.EntityModel', 'net.minecraft.client.model.geom.ModelPart', 'net.minecraft.client.model.geom.PartPose',
        'net.minecraft.client.model.geom.builders.CubeListBuilder', 'net.minecraft.client.model.geom.builders.LayerDefinition',
        'net.minecraft.client.model.geom.builders.MeshDefinition', 'net.minecraft.client.model.geom.builders.PartDefinition',
        'net.minecraft.client.renderer.entity.state.LivingEntityRenderState', 'net.minecraft.util.Mth'
    ], lines(
        modelDoc(c),
        `public class ${names.model} extends EntityModel<LivingEntityRenderState> {`,
        declare,
        '',
        `	public ${names.model}(ModelPart root) {`,
        '		super(root);',
        assign,
        '	}',
        '',
        '	public static LayerDefinition createLayer() {',
        '		MeshDefinition mesh = new MeshDefinition();',
        '		PartDefinition root = mesh.getRoot();',
        boxes(c, 'addOrReplaceChild', 'CubeListBuilder', 'texOffs', 'addBox', 'PartPose.offset'),
        '		return LayerDefinition.create(mesh, 64, 64);',
        '	}',
        '',
        '	@Override',
        '	public void setupAnim(LivingEntityRenderState state) {',
        '		super.setupAnim(state);',
        animation(c, 'Mth', ['xRot', 'yRot'], { yaw: 'state.yRot', pitch: 'state.xRot', time: 'state.walkAnimationPos', amount: 'state.walkAnimationSpeed' }),
        '	}',
        '}'));
}

function yarnRenderer(c: Context, packageName: string, entityPackage: string, names: Names): string {
    const states = c.since('1.21.2');
    const texture = identifier({ ...c, elementId: `textures/entity/${c.elementId}.png` });
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.client.rendering.v1.EntityModelLayerRegistry', 'net.fabricmc.fabric.api.client.rendering.v1.EntityRendererRegistry',
        'net.minecraft.client.render.entity.EntityRendererFactory', 'net.minecraft.client.render.entity.MobEntityRenderer',
        'net.minecraft.client.render.entity.model.EntityModelLayer',
        states && 'net.minecraft.client.render.entity.state.LivingEntityRenderState',
        'net.minecraft.util.Identifier', `${entityPackage}.${names.entity}`
    ], lines(
        c.t(`/** Dibuja la entidad: une su modelo con su textura. */`, `/** Draws the entity: joins its model with its texture. */`),
        `public class ${names.renderer} extends MobEntityRenderer<${names.entity}, ${states ? 'LivingEntityRenderState, ' : ''}${names.model}> {`,
        `	private static final Identifier TEXTURE = ${texture};`,
        `	private static final EntityModelLayer LAYER = new EntityModelLayer(${names.entity}.ID, "main");`,
        '',
        `	public ${names.renderer}(EntityRendererFactory.Context context) {`,
        c.t('		// El último número es el tamaño de la sombra.', '		// The last number is the size of the shadow.'),
        `		super(context, new ${names.model}(context.getPart(LAYER)), 0.4f);`,
        '	}',
        '',
        c.t('	/** Lo llama la clase de cliente del mod al arrancar. */', '	/** Called by the client class of the mod on startup. */'),
        '	public static void register() {',
        `		EntityModelLayerRegistry.registerModelLayer(LAYER, ${names.model}::getTexturedModelData);`,
        `		EntityRendererRegistry.register(${names.entity}.TYPE, ${names.renderer}::new);`,
        '	}',
        '',
        states && '	@Override\n	public LivingEntityRenderState createRenderState() {\n		return new LivingEntityRenderState();\n	}\n',
        '	@Override',
        `	public Identifier getTexture(${states ? 'LivingEntityRenderState state' : `${names.entity} entity`}) {`,
        '		return TEXTURE;',
        '	}',
        '}'));
}

function mojangRenderer(c: Context, packageName: string, entityPackage: string, names: Names): string {
    // Desde 26.4 los dibujantes de entidades están en un registro del cliente.
    const registry = c.since('26.4');
    return javaClass(packageName, [
        'net.fabricmc.fabric.api.client.rendering.v1.ModelLayerRegistry', 'net.minecraft.client.model.geom.ModelLayerLocation',
        'net.minecraft.client.renderer.entity.EntityRendererProvider', registry ? 'net.minecraft.client.renderer.entity.EntityRenderers' : 'net.fabricmc.fabric.api.client.rendering.v1.EntityRendererRegistry',
        registry && 'net.minecraft.client.core.registries.BuiltInClientRegistries',
        'net.minecraft.client.renderer.entity.MobRenderer', 'net.minecraft.client.renderer.entity.state.LivingEntityRenderState',
        'net.minecraft.resources.Identifier', `${entityPackage}.${names.entity}`
    ], lines(
        c.t(`/** Dibuja la entidad: une su modelo con su textura. */`, `/** Draws the entity: joins its model with its texture. */`),
        `public class ${names.renderer} extends MobRenderer<${names.entity}, LivingEntityRenderState, ${names.model}> {`,
        `	private static final Identifier TEXTURE = ${identifier({ ...c, elementId: `textures/entity/${c.elementId}.png` })};`,
        `	private static final ModelLayerLocation LAYER = new ModelLayerLocation(${names.entity}.ID, "main");`,
        '',
        `	public ${names.renderer}(EntityRendererProvider.Context context) {`,
        c.t('		// El último número es el tamaño de la sombra.', '		// The last number is the size of the shadow.'),
        `		super(context, new ${names.model}(context.bakeLayer(LAYER)), 0.4f);`,
        '	}',
        '',
        c.t('	/** Lo llama la clase de cliente del mod al arrancar. */', '	/** Called by the client class of the mod on startup. */'),
        '	public static void register() {',
        `		ModelLayerRegistry.registerModelLayer(LAYER, ${names.model}::createLayer);`,
        registry
            ? `		EntityRenderers.register(BuiltInClientRegistries.ENTITY_RENDERER, ${names.entity}.TYPE, ${names.renderer}::new);`
            : `		EntityRendererRegistry.register(${names.entity}.TYPE, ${names.renderer}::new);`,
        '	}',
        '',
        '	@Override\n	public LivingEntityRenderState createRenderState() {\n		return new LivingEntityRenderState();\n	}',
        '',
        '	@Override',
        '	public Identifier getTextureLocation(LivingEntityRenderState state) {',
        '		return TEXTURE;',
        '	}',
        '}'));
}
