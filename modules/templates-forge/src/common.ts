import type { TemplateRequest } from 'idemods-module-api';
import { type Context, createContext } from 'idemods-templates-fabric/dist/src/common.js';

/** Lo que cambia entre NeoForge y Forge, ya resuelto para la versión del proyecto. */
export interface FamilyContext extends Context {
    neo: boolean;
    /** Paquete raíz del loader. */
    root: string;
    /** Parámetro de los métodos `register`, con su import. */
    parameter: { type: string; name: string; import: string };
    /** Expresión que se pasa a `DeferredRegister.register`. */
    bus: string;
    /** `Identifier` desde 1.21.11; antes, `ResourceLocation`. */
    idType: string;
    /** Clase que devuelve `DeferredRegister.register`. */
    holder(registry: string, type: string): string;
    holderImport: string;
    /** Instrucción que escucha un evento del loader. */
    listen(event: string, handler: string): string;
}

export function createFamilyContext(request: TemplateRequest): FamilyContext {
    const c = createContext(request);
    const neo = request.loader === 'neoforge';
    // Forge cambió su sistema de eventos en 1.21.6.
    const busGroup = !neo && c.since('1.21.6');
    const root = neo ? 'net.neoforged.neoforge' : 'net.minecraftforge';
    const bus = neo ? 'modBus' : busGroup ? 'context.getModBusGroup()' : 'context.getModEventBus()';
    return {
        ...c,
        // NeoForge y Forge usan los nombres de Mojang en todas las versiones.
        mojang: true,
        neo,
        root,
        bus,
        parameter: neo
            ? { type: 'IEventBus', name: 'modBus', import: 'net.neoforged.bus.api.IEventBus' }
            : { type: 'FMLJavaModLoadingContext', name: 'context', import: 'net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext' },
        idType: c.since('1.21.11') ? 'Identifier' : 'ResourceLocation',
        holder: (registry, type) => neo ? `DeferredHolder<${registry}, ${type}>` : `RegistryObject<${type}>`,
        holderImport: `${root}.registries.${neo ? 'DeferredHolder' : 'RegistryObject'}`,
        listen: (event, handler) => {
            // De 1.21.6 a 1.21.8 estos eventos eran del mod; después, comunes a todo el juego.
            const target = !busGroup ? bus : c.since('1.21.9') ? `${event}.BUS` : `${event}.getBus(${bus})`;
            return `${target}.addListener(${handler});`;
        }
    };
}

/** Expresión Java que crea el identificador `mod:elemento`. */
export function identifier(c: FamilyContext, elementId = c.elementId): string {
    const args = `"${c.modId}", "${elementId}"`;
    return c.since('1.21') ? `${c.idType}.fromNamespaceAndPath(${args})` : `new ${c.idType}(${args})`;
}

/** Instrucción que añade la llamada, con la variable del método donde va. */
export function registration(c: FamilyContext, where: 'main' | 'client'): string {
    return `register(${c.layout[where]?.argument ?? c.parameter.name});`;
}
