import type { TemplateOutput } from 'idemods-module-api';
import { javaClass, lines } from 'idemods-templates-fabric/dist/src/common.js';
import { animation, boxes, entityDoc, entityOutput, fields, modelDoc, mojangModel, type Names } from 'idemods-templates-fabric/dist/src/entity.js';
import { eggColors } from 'idemods-templates-fabric/dist/src/textures.js';
import { type FamilyContext, identifier, registration } from './common.js';

/** Criatura pacífica de cuatro patas con modelo, textura y huevo propios. */
export function entity(c: FamilyContext): TemplateOutput {
    return entityOutput(c, {
        entity: (_, packageName, names) => entityClass(c, packageName, names),
        // El modelo no depende del loader: desde 1.21.2 es el mismo que en Fabric.
        model: (_, packageName, entityPackage, names) => c.since('1.21.2')
            ? mojangModel(c, packageName, entityPackage, names)
            : oldModel(c, packageName, entityPackage, names),
        renderer: (_, packageName, entityPackage, names) => renderer(c, packageName, entityPackage, names)
    }, where => registration(c, where));
}

function entityClass(c: FamilyContext, packageName: string, names: Names): string {
    const keys = c.since('1.21.2');
    const egg = `${c.elementId}_spawn_egg`;
    const [first, second] = eggColors(`${c.modId}:${c.elementId}`);
    const settings = keys ? 'new Item.Properties()\n			.setId(ResourceKey.create(Registries.ITEM, EGG_ID))' : 'new Item.Properties()';
    // Con los colores en el código hace falta una versión del loader que espere a la entidad.
    const colors = !c.since('1.21.4');
    const deferred = colors && !(c.neo && c.since('1.21.2'));
    const eggClass = !deferred ? 'SpawnEggItem' : c.neo ? 'DeferredSpawnEggItem' : 'ForgeSpawnEggItem';
    const createEgg = c.since('1.21.9')
        ? `new SpawnEggItem(${settings}\n			.${c.since('26.4') ? 'spawns' : 'spawnEgg'}(TYPE.get()))`
        : colors ? `new ${eggClass}(${deferred ? 'TYPE' : 'TYPE.get()'}, ${first}, ${second}, ${settings})` : `new SpawnEggItem(TYPE.get(), ${settings})`;
    return javaClass(packageName, [
        c.parameter.import, `${c.root}.event.BuildCreativeModeTabContentsEvent`, `${c.root}.event.entity.EntityAttributeCreationEvent`,
        `${c.root}.registries.DeferredRegister`, c.holderImport, deferred ? `${c.root}.common.${eggClass}` : 'net.minecraft.world.item.SpawnEggItem',
        'net.minecraft.core.registries.Registries', `net.minecraft.resources.${c.idType}`, keys && 'net.minecraft.resources.ResourceKey',
        'net.minecraft.world.entity.EntityType', 'net.minecraft.world.entity.Mob', 'net.minecraft.world.entity.MobCategory', 'net.minecraft.world.entity.PathfinderMob',
        'net.minecraft.world.entity.ai.attributes.AttributeSupplier', 'net.minecraft.world.entity.ai.attributes.Attributes',
        'net.minecraft.world.entity.ai.goal.FloatGoal', 'net.minecraft.world.entity.ai.goal.LookAtPlayerGoal', 'net.minecraft.world.entity.ai.goal.PanicGoal',
        'net.minecraft.world.entity.ai.goal.RandomLookAroundGoal', 'net.minecraft.world.entity.ai.goal.WaterAvoidingRandomStrollGoal',
        'net.minecraft.world.entity.player.Player', 'net.minecraft.world.item.CreativeModeTabs', 'net.minecraft.world.item.Item', 'net.minecraft.world.level.Level'
    ], lines(
        entityDoc(c, names),
        `public class ${names.entity} extends PathfinderMob {`,
        `	public static final ${c.idType} ID = ${identifier(c)};`,
        `	public static final ${c.idType} EGG_ID = ${identifier(c, egg)};`,
        '',
        c.t('	// El juego registra cada cosa a su tiempo: aquí se apunta lo que hay que crear.', '	// The game registers things in its own time: this notes down what to create.'),
        `	private static final DeferredRegister<EntityType<?>> ENTITIES = DeferredRegister.create(Registries.ENTITY_TYPE, "${c.modId}");`,
        `	private static final DeferredRegister<Item> ITEMS = DeferredRegister.create(Registries.ITEM, "${c.modId}");`,
        '',
        `	public static final ${c.holder('EntityType<?>', `EntityType<${names.entity}>`)} TYPE = ENTITIES.register("${c.elementId}", () -> EntityType.Builder`,
        `			.of(${names.entity}::new, MobCategory.CREATURE)`,
        c.t('			// Ancho y alto, en bloques.', '			// Width and height, in blocks.'),
        '			.sized(0.7f, 1.0f)',
        `			.build(${keys ? 'ResourceKey.create(Registries.ENTITY_TYPE, ID)' : 'ID.toString()'}));`,
        '',
        `	public static final ${c.holder('Item', 'Item')} SPAWN_EGG = ITEMS.register("${egg}", () -> ${createEgg});`,
        '',
        `	public ${names.entity}(EntityType<? extends ${names.entity}> type, Level level) {`,
        '		super(type, level);',
        '	}',
        '',
        c.t('	/** Lo llama la clase principal del mod al arrancar. */', '	/** Called by the main class of the mod on startup. */'),
        `	public static void register(${c.parameter.type} ${c.parameter.name}) {`,
        `		ENTITIES.register(${c.bus});`,
        `		ITEMS.register(${c.bus});`,
        `		${c.listen('EntityAttributeCreationEvent', `${names.entity}::addAttributes`)}`,
        `		${c.listen('BuildCreativeModeTabContentsEvent', `${names.entity}::addToCreativeTab`)}`,
        '	}',
        '',
        '	private static void addAttributes(EntityAttributeCreationEvent event) {',
        '		event.put(TYPE.get(), createAttributes().build());',
        '	}',
        '',
        '	private static void addToCreativeTab(BuildCreativeModeTabContentsEvent event) {',
        '		if (event.getTabKey() == CreativeModeTabs.SPAWN_EGGS) {',
        '			event.accept(SPAWN_EGG.get());',
        '		}',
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

/** Modelo para versiones anteriores a 1.21.2, que recibe la entidad en vez de su estado. */
function oldModel(c: FamilyContext, packageName: string, entityPackage: string, names: Names): string {
    const { declare, assign } = fields('root', 'getChild');
    return javaClass(packageName, [
        'net.minecraft.client.model.HierarchicalModel', 'net.minecraft.client.model.geom.ModelPart', 'net.minecraft.client.model.geom.PartPose',
        'net.minecraft.client.model.geom.builders.CubeListBuilder', 'net.minecraft.client.model.geom.builders.LayerDefinition',
        'net.minecraft.client.model.geom.builders.MeshDefinition', 'net.minecraft.client.model.geom.builders.PartDefinition',
        'net.minecraft.util.Mth', `${entityPackage}.${names.entity}`
    ], lines(
        modelDoc(c),
        `public class ${names.model} extends HierarchicalModel<${names.entity}> {`,
        '	private final ModelPart root;',
        declare,
        '',
        `	public ${names.model}(ModelPart root) {`,
        '		this.root = root;',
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
        '	@Override\n	public ModelPart root() {\n		return root;\n	}\n',
        '	@Override',
        `	public void setupAnim(${names.entity} entity, float limbSwing, float limbSwingAmount, float ageInTicks, float headYaw, float headPitch) {`,
        animation(c, 'Mth', ['xRot', 'yRot'], { yaw: 'headYaw', pitch: 'headPitch', time: 'limbSwing', amount: 'limbSwingAmount' }),
        '	}',
        '}'));
}

function renderer(c: FamilyContext, packageName: string, entityPackage: string, names: Names): string {
    const states = c.since('1.21.2');
    // Desde la 26.4 los renderizadores son un registro más del juego y ya no hay evento.
    const registry = c.since('26.4');
    return javaClass(packageName, [
        c.parameter.import, `${c.root}.client.event.EntityRenderersEvent`, registry && `${c.root}.registries.DeferredRegister`,
        registry && 'net.minecraft.client.core.registries.ClientRegistries',
        'net.minecraft.client.model.geom.ModelLayerLocation', 'net.minecraft.client.renderer.entity.EntityRendererProvider',
        'net.minecraft.client.renderer.entity.MobRenderer', states && 'net.minecraft.client.renderer.entity.state.LivingEntityRenderState',
        `net.minecraft.resources.${c.idType}`, `${entityPackage}.${names.entity}`
    ], lines(
        c.t('/** Dibuja la entidad: une su modelo con su textura. */', '/** Draws the entity: joins its model with its texture. */'),
        `public class ${names.renderer} extends MobRenderer<${names.entity}, ${states ? 'LivingEntityRenderState, ' : ''}${names.model}> {`,
        `	private static final ${c.idType} TEXTURE = ${identifier(c, `textures/entity/${c.elementId}.png`)};`,
        `	private static final ModelLayerLocation LAYER = new ModelLayerLocation(${names.entity}.ID, "main");`,
        '',
        `	public ${names.renderer}(EntityRendererProvider.Context context) {`,
        c.t('		// El último número es el tamaño de la sombra.', '		// The last number is the size of the shadow.'),
        `		super(context, new ${names.model}(context.bakeLayer(LAYER)), 0.4f);`,
        '	}',
        '',
        c.t('	/** Lo llama la clase de cliente del mod al arrancar. */', '	/** Called by the client class of the mod on startup. */'),
        `	public static void register(${c.parameter.type} ${c.parameter.name}) {`,
        `		${c.listen('EntityRenderersEvent.RegisterLayerDefinitions', `${names.renderer}::registerLayer`)}`,
        registry
            ? `		DeferredRegister<EntityRendererProvider<?>> renderers = DeferredRegister.create(ClientRegistries.ENTITY_RENDERER, "${c.modId}");
${c.t('		// Con el mismo ID que la entidad: así el juego sabe a cuál pertenece.', '		// Same ID as the entity: that is how the game links them.')}
		renderers.register("${c.elementId}", () -> (EntityRendererProvider<${names.entity}>) ${names.renderer}::new);
		renderers.register(${c.bus});`
            : `		${c.listen('EntityRenderersEvent.RegisterRenderers', `${names.renderer}::registerRenderer`)}`,
        '	}',
        '',
        '	private static void registerLayer(EntityRenderersEvent.RegisterLayerDefinitions event) {',
        `		event.registerLayerDefinition(LAYER, ${names.model}::createLayer);`,
        '	}',
        '',
        !registry && `	private static void registerRenderer(EntityRenderersEvent.RegisterRenderers event) {
		event.registerEntityRenderer(${names.entity}.TYPE.get(), ${names.renderer}::new);
	}
`,
        states && '	@Override\n	public LivingEntityRenderState createRenderState() {\n		return new LivingEntityRenderState();\n	}\n',
        '	@Override',
        `	public ${c.idType} getTextureLocation(${states ? 'LivingEntityRenderState state' : `${names.entity} entity`}) {`,
        '		return TEXTURE;',
        '	}',
        '}'));
}
