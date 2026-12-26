import type { TemplateOutput } from 'idemods-module-api';
import { type Context, javaClass } from './common.js';

/**
 * Nombre de Yarn de cada clase de Minecraft que usan las plantillas, a partir del de Mojang.
 * Así cada plantilla se escribe una vez: `j.use('net.minecraft…')` añade el import correcto.
 */
const YARN: Record<string, string> = {
    'client.DeltaTracker': 'client.render.RenderTickCounter',
    'client.Minecraft': 'client.MinecraftClient',
    'core.BlockPos': 'util.math.BlockPos',
    'core.HolderLookup': 'registry.RegistryWrapper',
    'core.NonNullList': 'util.collection.DefaultedList',
    'core.Registry': 'registry.Registry',
    'core.registries.BuiltInRegistries': 'registry.Registries',
    'core.registries.Registries': 'registry.RegistryKeys',
    'nbt.CompoundTag': 'nbt.NbtCompound',
    'network.chat.Component': 'text.Text',
    'resources.Identifier': 'util.Identifier',
    'resources.ResourceKey': 'registry.RegistryKey',
    'sounds.SoundEvents': 'sound.SoundEvents',
    'sounds.SoundSource': 'sound.SoundCategory',
    'tags.BiomeTags': 'registry.tag.BiomeTags',
    'world.ContainerHelper': 'inventory.Inventories',
    'world.Containers': 'util.ItemScatterer',
    'world.InteractionHand': 'util.Hand',
    'world.InteractionResult': 'util.ActionResult',
    'world.InteractionResultHolder': 'util.TypedActionResult',
    'world.SimpleContainer': 'inventory.SimpleInventory',
    'world.SimpleMenuProvider': 'screen.SimpleNamedScreenHandlerFactory',
    'world.effect.MobEffectInstance': 'entity.effect.StatusEffectInstance',
    'world.effect.MobEffects': 'entity.effect.StatusEffects',
    'world.entity.LivingEntity': 'entity.LivingEntity',
    'world.entity.player.Player': 'entity.player.PlayerEntity',
    'world.food.FoodProperties': 'component.type.FoodComponent',
    'world.inventory.DispenserMenu': 'screen.Generic3x3ContainerScreenHandler',
    'world.item.BlockItem': 'item.BlockItem',
    'world.item.CreativeModeTabs': 'item.ItemGroups',
    'world.item.Item': 'item.Item',
    'world.item.ItemStack': 'item.ItemStack',
    'world.item.Items': 'item.Items',
    'world.item.SwordItem': 'item.SwordItem',
    'world.item.Tiers': 'item.ToolMaterials',
    'world.item.ToolMaterial': 'item.ToolMaterial',
    'world.level.Level': 'world.World',
    'world.level.block.Block': 'block.Block',
    'world.level.block.Blocks': 'block.Blocks',
    'world.level.block.EntityBlock': 'block.BlockEntityProvider',
    'world.level.block.entity.BlockEntity': 'block.entity.BlockEntity',
    'world.level.block.entity.BlockEntityTicker': 'block.entity.BlockEntityTicker',
    'world.level.block.entity.BlockEntityType': 'block.entity.BlockEntityType',
    'world.level.block.state.BlockBehaviour': 'block.AbstractBlock',
    'world.level.block.state.BlockState': 'block.BlockState',
    'world.level.levelgen.GenerationStep': 'world.gen.GenerationStep',
    'world.level.storage.ValueInput': 'storage.ReadView',
    'world.level.storage.ValueOutput': 'storage.WriteView',
    'world.phys.BlockHitResult': 'util.hit.BlockHitResult',
    'world.phys.Vec3': 'util.math.Vec3d'
};

/** Una clase Java en construcción: apunta los imports según se usan los nombres. */
export class JavaFile {
    protected readonly imports = new Set<string>();

    constructor(readonly c: Context, readonly packageName: string) { }

    /** Import de una clase que se llama igual en todas las versiones. */
    add(className: string): string {
        this.imports.add(className);
        return className.split('.').pop()!;
    }

    /** Clase de Minecraft por su nombre de Mojang, sin `net.minecraft.`. */
    use(mojangName: string): string {
        if (this.c.mojang) {
            return this.add(`net.minecraft.${mojangName === 'resources.Identifier' && !this.c.since('1.21.11') ? 'resources.ResourceLocation' : mojangName}`);
        }
        const name = YARN[mojangName];
        if (!name) {
            throw new Error(`Falta el nombre de Yarn de ${mojangName}`);
        }
        // Los datos de comida cambiaron de paquete al llegar los componentes.
        return this.add(`net.minecraft.${mojangName === 'world.food.FoodProperties' && !this.c.since('1.20.5') ? 'item.FoodComponent' : name}`);
    }

    /** Elige el nombre de un método o campo según el idioma del código. */
    pick(yarn: string, mojang: string): string {
        return this.c.mojang ? mojang : yarn;
    }

    build(body: string): string {
        return javaClass(this.packageName, [...this.imports].filter(i => i.slice(0, i.lastIndexOf('.')) !== this.packageName), body);
    }
}

export type Tab = 'building' | 'natural' | 'functional' | 'tools' | 'combat' | 'food' | 'ingredients';

/** Lo que cada loader hace a su manera. Las plantillas solo hablan con esto. */
export interface Platform {
    /** Campos `static` con lo que se registra y el método `register`. */
    item(j: JavaFile, className: string, create: (properties: string) => string, tab: Tab): string;
    block(j: JavaFile, className: string, properties: string, tab: Tab, machine?: MachineType): string;
    /** Expresión con el bloque, el objeto o el tipo ya registrado. */
    value(field: string): string;
    /** Método `register` de una clase que solo escucha eventos. */
    blockBroken(j: JavaFile, className: string): string;
    hud(j: JavaFile, className: string): string;
    /** Hace que el mineral aparezca al generar el mundo. */
    ore: { files(): TemplateOutput['files']; method(j: JavaFile): string; statement: string };
    /** Dónde se declara el archivo de mixins. */
    mixins(config: string): Pick<TemplateOutput, 'mergeJson' | 'appendText'>;
    registration(where: 'main' | 'client'): string;
}

/** Bloque con memoria propia: la clase que guarda sus datos. */
export interface MachineType {
    entityClass: string;
}
