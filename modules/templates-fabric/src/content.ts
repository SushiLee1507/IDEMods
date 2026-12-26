import type { TemplateOutput } from 'idemods-module-api';
import { blockOutput } from './blocks.js';
import { type Context, javaPath, json, lines, translations } from './common.js';
import { JavaFile, type Platform, type Tab } from './java.js';
import { itemTexture, type ItemShape, oreTexture } from './textures.js';

const doc = (...text: string[]): string => `/**\n${text.map(t => ` * ${t}`.trimEnd()).join('\n')}\n */`;

interface ItemOptions {
    shape: ItemShape;
    tab: Tab;
    /** Se sujeta como una herramienta en vez de plano sobre la mano. */
    handheld?: boolean;
    about: string;
    extends?: (j: JavaFile) => string;
    create?: (j: JavaFile, className: string, properties: string) => string;
    init?: (j: JavaFile, className: string) => string;
    members?: (j: JavaFile) => string;
}

function itemOutput(c: Context, p: Platform, options: ItemOptions): TemplateOutput {
    const className = `${c.className}Item`;
    const j = new JavaFile(c, `${c.layout.packageName}.item`);
    const assets = `${c.layout.resources}/assets/${c.modId}`;
    const model = `${c.modId}:item/${c.elementId}`;
    const open = javaPath(c.layout.java, j.packageName, className);
    const properties = j.pick('Settings', 'Properties');
    const parent = options.extends?.(j) ?? j.use('world.item.Item');
    const body = lines(
        doc(`${c.name}: ${options.about}`, '',
            `${c.t('Su dibujo está en', 'Its picture is in')} assets/${c.modId}/textures/item/${c.elementId}.png (16x16).`),
        `public class ${className} extends ${parent} {`,
        p.item(j, className, props => options.create?.(j, className, props) ?? `new ${className}(${props})`, options.tab),
        '',
        options.init?.(j, className) ?? `	public ${className}(${properties} ${properties.toLowerCase()}) {\n		super(${properties.toLowerCase()});\n	}`,
        options.members ? `\n${options.members(j)}` : false,
        '}');
    return {
        files: [
            { path: open, content: j.build(body) },
            { path: `${assets}/textures/item/${c.elementId}.png`, content: itemTexture(`${c.modId}:${c.elementId}`, options.shape) },
            {
                path: `${assets}/models/item/${c.elementId}.json`,
                content: json({ parent: `minecraft:item/${options.handheld ? 'handheld' : 'generated'}`, textures: { layer0: model } })
            },
            ...(c.since('1.21.4') ? [{ path: `${assets}/items/${c.elementId}.json`, content: json({ model: { type: 'minecraft:model', model } }) }] : [])
        ],
        mergeJson: translations(c, { [`item.${c.modId}.${c.elementId}`]: { es: c.name, en: c.name } }),
        calls: [{ where: 'main', className: `${j.packageName}.${className}`, statement: `${className}.${p.registration('main')}` }],
        open
    };
}

export function item(c: Context, p: Platform): TemplateOutput {
    return itemOutput(c, p, {
        shape: 'gem', tab: 'ingredients',
        about: c.t('un objeto sencillo, para coleccionar o fabricar cosas.', 'a simple item, to collect or craft with.')
    });
}

export function food(c: Context, p: Platform): TemplateOutput {
    return itemOutput(c, p, {
        shape: 'food', tab: 'food',
        about: c.t('comida que además cura durante unos segundos.', 'food that also heals for a few seconds.'),
        create: (j, className, properties) => {
            const type = j.use('world.food.FoodProperties');
            const saturation = c.mojang && !c.since('1.20.5') ? 'saturationMod' : 'saturationModifier';
            const nutrition = !c.mojang && !c.since('1.20.5') ? 'hunger' : 'nutrition';
            return `new ${className}(${properties}
${c.t('			// Hambre que quita (2 = un muslo) y cuánto tarda en volver.', '			// Hunger it restores (2 = one drumstick) and how long it lasts.')}
			.food(new ${type}.Builder().${nutrition}(6).${saturation}(0.6f).build()))`;
        },
        members: j => `	${c.t('/** Se ejecuta al terminar de comerlo. */', '/** Runs when you finish eating it. */')}
	@Override
	public ${j.use('world.item.ItemStack')} ${j.pick('finishUsing', 'finishUsingItem')}(ItemStack stack, ${j.use('world.level.Level')} level, ${j.use('world.entity.LivingEntity')} eater) {
		if (!level.${j.pick('isClient', 'isClientSide')}()) {
			${c.t('// Regeneración durante 5 segundos (20 ticks = 1 segundo).', '// Regeneration for 5 seconds (20 ticks = 1 second).')}
			eater.${j.pick('addStatusEffect', 'addEffect')}(new ${j.use('world.effect.MobEffectInstance')}(${j.use('world.effect.MobEffects')}.REGENERATION, 5 * 20));
		}
		return super.${j.pick('finishUsing', 'finishUsingItem')}(stack, level, eater);
	}`
    });
}

export function sword(c: Context, p: Platform): TemplateOutput {
    // Las espadas dejaron de tener clase propia en 1.21.5 y son objetos con ciertas propiedades.
    const plain = c.since('1.21.5');
    const components = c.since('1.20.5');
    const material = (j: JavaFile): string => c.since('1.21.2') ? `${j.use('world.item.ToolMaterial')}.IRON` : `${j.use('world.item.Tiers')}.IRON`;
    const inConstructor = !plain && (!components || c.since('1.21.2'));
    const note = c.t('			// Material (dureza), daño extra y velocidad (cuanto más cerca de 0, más rápida).', '			// Material (durability), extra damage and speed (closer to 0 is faster).');
    return itemOutput(c, p, {
        shape: 'sword', tab: 'combat', handheld: true,
        about: c.t('espada que prende fuego a quien golpea.', 'sword that sets whatever it hits on fire.'),
        extends: j => plain ? j.use('world.item.Item') : j.use('world.item.SwordItem'),
        create: (j, className, properties) => plain
            ? `new ${className}(${properties}\n${note}\n			.sword(${material(j)}, 3.0f, -2.4f))`
            : inConstructor ? `new ${className}(${properties})`
                : `new ${className}(${properties}\n${note}\n			.${j.pick('attributeModifiers', 'attributes')}(SwordItem.${j.pick('createAttributeModifiers', 'createAttributes')}(${material(j)}, 3, -2.4f)))`,
        init: plain ? undefined : (j, className) => {
            const type = `${j.use('world.item.Item')}.${j.pick('Settings', 'Properties')}`;
            return lines(
                `	public ${className}(${type} settings) {`,
                inConstructor && note.replace('\t\t\t', '\t\t'),
                `		super(${material(j)}, ${inConstructor ? '3, -2.4f, ' : ''}settings);`,
                '	}');
        },
        members: j => {
            const nothing = c.since('1.21.5');
            const method = j.pick('postHit', 'hurtEnemy');
            const burn = c.mojang ? components ? 'igniteForSeconds' : 'setSecondsOnFire' : 'setOnFireFor';
            return `	${c.t('/** Se ejecuta en cada golpe. */', '/** Runs on every hit. */')}
	@Override
	public ${nothing ? 'void' : 'boolean'} ${method}(${j.use('world.item.ItemStack')} stack, ${j.use('world.entity.LivingEntity')} target, LivingEntity attacker) {
		${c.t('// Segundos que arde.', '// Seconds it burns.')}
		target.${burn}(4);
		${nothing ? '' : 'return '}super.${method}(stack, target, attacker);
	}`;
        }
    });
}

export function wand(c: Context, p: Platform): TemplateOutput {
    const holder = !c.since('1.21.2');
    return itemOutput(c, p, {
        shape: 'wand', tab: 'tools', handheld: true,
        about: c.t('varita que te impulsa hacia donde miras.', 'wand that launches you where you look.'),
        create: (j, className, properties) => `new ${className}(${properties}\n			.${j.pick('maxCount', 'stacksTo')}(1))`,
        members: j => {
            const hand = j.use('world.InteractionHand');
            const result = holder ? `${j.use('world.InteractionResultHolder')}<${j.use('world.item.ItemStack')}>` : j.use('world.InteractionResult');
            const stack = `player.${j.pick('getStackInHand', 'getItemInHand')}(hand)`;
            const client = `level.${j.pick('isClient', 'isClientSide')}()`;
            return `	${c.t('/** Se ejecuta con el clic derecho. */', '/** Runs on right-click. */')}
	@Override
	public ${result} use(${j.use('world.level.Level')} level, ${j.use('world.entity.player.Player')} player, ${hand} hand) {
		${c.t('// Fuerza del impulso: prueba a cambiarla con el juego abierto.', '// Strength of the push: try changing it with the game open.')}
		${j.use('world.phys.Vec3')} push = player.${j.pick('getRotationVector', 'getLookAngle')}().${j.pick('multiply', 'scale')}(1.5);
		player.${j.pick('setVelocity', 'setDeltaMovement')}(push);
		${c.t('// Olvida la caída anterior, para no hacerte daño al usarla en el aire.', '// Forgets the previous fall, so using it in the air does not hurt you.')}
		player.${j.pick('onLanding', 'resetFallDistance')}();
		if (!${client}) {
			level.playSound(null, player.${j.pick('getBlockPos', 'blockPosition')}(), ${j.use('sounds.SoundEvents')}.${j.pick('ENTITY_FIREWORK_ROCKET_LAUNCH', 'FIREWORK_ROCKET_LAUNCH')}, ${j.use('sounds.SoundSource')}.PLAYERS, 1.0f, 1.0f);
		}
		${c.t('// Un segundo de espera entre usos (20 ticks = 1 segundo).', '// One second between uses (20 ticks = 1 second).')}
		player.${j.pick('getItemCooldownManager', 'getCooldowns')}().${j.pick('set', 'addCooldown')}(${holder ? 'this' : stack}, 20);
		return ${holder ? `InteractionResultHolder.sidedSuccess(${stack}, ${client})`.replace('InteractionResultHolder.sidedSuccess', j.pick('TypedActionResult.success', 'InteractionResultHolder.sidedSuccess')) : `${j.use('world.InteractionResult')}.SUCCESS`};
	}`;
        }
    });
}

export function ore(c: Context, p: Platform): TemplateOutput {
    const id = `${c.modId}:${c.elementId}`;
    const worldgen = `${c.layout.resources}/data/${c.modId}/worldgen`;
    // Desde 26.3 los ajustes ya no van dentro de `config` y la carpeta se llama `feature`.
    const flat = c.since('26.3');
    const config = {
        size: 8,
        discard_chance_on_air_exposure: 0,
        targets: ['stone', 'deepslate'].map(rock => ({
            target: { predicate_type: 'minecraft:tag_match', tag: `minecraft:${rock}_ore_replaceables` },
            state: flat ? id : { Name: id }
        }))
    };
    const output = blockOutput(c, false, (_, packageName, className) => {
        const j = new JavaFile(c, packageName);
        const code = p.block(j, className, `\n			.strength(3.0f, 3.0f)\n${c.t('			// Sin el pico adecuado no suelta nada.', '			// Drops nothing without the right pickaxe.')}\n			.${j.pick('requiresTool', 'requiresCorrectToolForDrops')}()`, 'natural');
        const properties = j.pick('Settings', 'Properties');
        return j.build(lines(
            doc(`${c.name}: ${c.t('mineral que aparece bajo tierra al generar mundo nuevo.', 'ore found underground in newly generated terrain.')}`, '',
                c.t('En los mundos que ya tengas solo sale en zonas que aún no hayas visitado.', 'In existing worlds it only shows up in areas you have not visited yet.'),
                `- data/${c.modId}/worldgen/${flat ? 'feature' : 'configured_feature'}/${c.elementId}.json: ${c.t('tamaño de cada veta', 'size of each vein')}`,
                `- data/${c.modId}/worldgen/placed_feature/${c.elementId}.json: ${c.t('cuántas vetas y a qué altura', 'how many veins and at what height')}`),
            `public class ${className} extends Block {`,
            // La llamada va al final de `register`, que siempre es el último método de `code`.
            p.ore.statement ? code.replace(/\t\}$/, `${p.ore.statement}\t}`) : code,
            '',
            `	public ${className}(${properties} ${properties.toLowerCase()}) {\n		super(${properties.toLowerCase()});\n	}`,
            p.ore.statement ? `\n${p.ore.method(j)}` : false,
            '}'));
    }, p.registration('main'));
    output.files = output.files.map(f => f.path.endsWith('.png') ? { ...f, content: oreTexture(id) } : f);
    output.files.push(
        { path: `${worldgen}/${flat ? 'feature' : 'configured_feature'}/${c.elementId}.json`, content: json({ type: 'minecraft:ore', ...(flat ? config : { config }) }) },
        {
            path: `${worldgen}/placed_feature/${c.elementId}.json`,
            content: json({
                feature: id,
                placement: [
                    { type: 'minecraft:count', count: 10 },
                    { type: 'minecraft:in_square' },
                    { type: 'minecraft:height_range', height: { type: 'minecraft:uniform', min_inclusive: { above_bottom: 0 }, max_inclusive: { absolute: 64 } } },
                    { type: 'minecraft:biome' }
                ]
            })
        },
        ...p.ore.files());
    output.mergeJson.push({
        path: `${c.layout.resources}/data/minecraft/tags/${c.since('1.21') ? 'block' : 'blocks'}/needs_iron_tool.json`, value: { replace: false, values: [id] }
    });
    return output;
}

export function machine(c: Context, p: Platform): TemplateOutput {
    const entityClass = `${c.className}BlockEntity`;
    const output = blockOutput(c, false, (_, packageName, className) => machineBlock(new JavaFile(c, packageName), p, className, entityClass), p.registration('main'), true);
    const packageName = `${c.layout.packageName}.block`;
    output.files.push({ path: javaPath(c.layout.java, packageName, entityClass), content: machineEntity(new JavaFile(c, packageName), p, `${c.className}Block`, entityClass) });
    return output;
}

function machineBlock(j: JavaFile, p: Platform, className: string, entityClass: string): string {
    const { c } = j;
    const hand = !c.since('1.20.5');
    const properties = j.pick('Settings', 'Properties');
    const [state, level, pos] = [j.use('world.level.block.state.BlockState'), j.use('world.level.Level'), j.use('core.BlockPos')];
    const entity = j.use('world.level.block.entity.BlockEntity');
    const client = `level.${j.pick('isClient', 'isClientSide')}()`;
    const result = j.use('world.InteractionResult');
    const fields = p.block(j, className, '\n			.strength(3.5f, 6.0f)', 'functional', { entityClass });
    const use = j.pick('onUse', hand ? 'use' : 'useWithoutItem');
    const menu = `new ${j.use('world.SimpleMenuProvider')}(
					(id, inventory, user) -> new ${j.use('world.inventory.DispenserMenu')}(id, inventory, machine.items), ${j.pick('getName', 'getName')}())`;
    return j.build(lines(
        doc(`${c.name}: ${c.t('máquina que convierte carbón en diamantes.', 'machine that turns coal into diamonds.')}`, '',
            c.t('Clic derecho para abrirla: el carbón va en la primera casilla y el resultado sale en la última.', 'Right-click to open it: coal goes in the first slot and the result comes out in the last.'),
            c.t(`Lo que hace y lo que guarda está en ${entityClass}.`, `What it does and what it stores is in ${entityClass}.`)),
        `public class ${className} extends Block implements ${j.use('world.level.block.EntityBlock')} {`,
        fields,
        '',
        `	public ${className}(${properties} ${properties.toLowerCase()}) {\n		super(${properties.toLowerCase()});\n	}`,
        '',
        c.t('	/** Cada bloque colocado tiene su propia memoria. */', '	/** Every placed block has its own memory. */'),
        '	@Override',
        `	public ${entity} ${j.pick('createBlockEntity', 'newBlockEntity')}(${pos} pos, ${state} state) {`,
        `		return new ${entityClass}(pos, state);`,
        '	}',
        '',
        c.t('	/** El juego llama a `tick` 20 veces por segundo; solo hace falta en el servidor. */', '	/** The game calls `tick` 20 times per second; only the server needs it. */'),
        '	@Override',
        `	public <T extends BlockEntity> ${j.use('world.level.block.entity.BlockEntityTicker')}<T> getTicker(${level} level, BlockState state, ${j.use('world.level.block.entity.BlockEntityType')}<T> type) {`,
        `		return ${client} ? null : (world, pos, current, entity) -> {`,
        `			if (entity instanceof ${entityClass} machine) {`,
        '				machine.tick();',
        '			}',
        '		};',
        '	}',
        '',
        c.t('	/** Clic derecho: abre la ventana de 3x3 casillas. */', '	/** Right-click: opens the 3x3 window. */'),
        '	@Override',
        `	${hand ? 'public' : 'protected'} ${result} ${use}(BlockState state, Level level, BlockPos pos, ${j.use('world.entity.player.Player')} player, ${hand ? `${j.use('world.InteractionHand')} hand, ` : ''}${j.use('world.phys.BlockHitResult')} hit) {`.replace('Level level', `${level} level`),
        `		if (!${client} && level.getBlockEntity(pos) instanceof ${entityClass} machine) {`,
        `			player.${j.pick('openHandledScreen', 'openMenu')}(${menu});`,
        '		}',
        `		return ${result}.SUCCESS;`,
        '	}',
        !c.since('1.21.5') && lines(
            '',
            c.t('	/** Al romperla, suelta lo que tenía dentro. */', '	/** When broken, it drops what was inside. */'),
            '	@Override',
            `	${hand ? 'public' : 'protected'} void ${j.pick('onStateReplaced', 'onRemove')}(BlockState state, ${level} level, BlockPos pos, BlockState newState, boolean moved) {`,
            `		if (!state.${j.pick('isOf', 'is')}(newState.getBlock()) && level.getBlockEntity(pos) instanceof ${entityClass} machine) {`,
            `			${j.use('world.Containers')}.${j.pick('spawn', 'dropContents')}(level, pos, machine.items);`,
            '		}',
            `		super.${j.pick('onStateReplaced', 'onRemove')}(state, level, pos, newState, moved);`,
            '	}'),
        '}'));
}

function machineEntity(j: JavaFile, p: Platform, blockClass: string, className: string): string {
    const { c } = j;
    const views = c.since('1.21.6');
    const lookup = c.since('1.20.5') && !views;
    const [state, pos, stack, items] = [j.use('world.level.block.state.BlockState'), j.use('core.BlockPos'), j.use('world.item.ItemStack'), j.use('world.item.Items')];
    const [list, helper, container] = [j.use('core.NonNullList'), j.use('world.ContainerHelper'), j.use('world.SimpleContainer')];
    const input = views ? j.use('world.level.storage.ValueInput') : j.use('nbt.CompoundTag');
    const output = views ? j.use('world.level.storage.ValueOutput') : j.use('nbt.CompoundTag');
    const provider = lookup ? `, ${j.use('core.HolderLookup')}.${j.pick('WrapperLookup', 'Provider')} registries` : '';
    const extra = lookup ? ', registries' : '';
    const load = j.pick(views ? 'readData' : 'readNbt', lookup || views ? 'loadAdditional' : 'load');
    const save = j.pick(views ? 'writeData' : 'writeNbt', 'saveAdditional');
    const [getItem, setItem, changed] = [j.pick('getStack', 'getItem'), j.pick('setStack', 'setItem'), j.pick('markDirty', 'setChanged')];
    const withSize = `${list}<${stack}> stacks = ${list}.${j.pick('ofSize', 'withSize')}(items.${j.pick('size', 'getContainerSize')}(), ${stack}.EMPTY);`;
    return j.build(lines(
        c.t(`/** Memoria y funcionamiento de {@link ${blockClass}}. */`, `/** Memory and behaviour of {@link ${blockClass}}. */`),
        `public class ${className} extends ${j.use('world.level.block.entity.BlockEntity')} {`,
        c.t('	/** Casillas: entra por la primera y sale por la última. */', '	/** Slots: in through the first, out through the last. */'),
        '	private static final int INPUT = 0;',
        '	private static final int OUTPUT = 8;',
        c.t('	/** Lo que tarda cada pieza (20 ticks = 1 segundo). */', '	/** Time each piece takes (20 ticks = 1 second). */'),
        '	private static final int TIME = 5 * 20;',
        '',
        `	final ${container} items = new ${container}(9) {`,
        '		@Override',
        `		public void ${changed}() {`,
        `			super.${changed}();`,
        c.t('			// Avisa al juego de que hay algo nuevo que guardar.', '			// Tells the game there is something new to save.'),
        `			${className}.this.${changed}();`,
        '		}',
        '	};',
        '	private int progress;',
        '',
        `	public ${className}(${pos} pos, ${state} state) {`,
        `		super(${blockClass}.${p.value('TYPE')}, pos, state);`,
        '	}',
        '',
        '	void tick() {',
        `		${stack} fuel = items.${getItem}(INPUT);`,
        `		${stack} result = items.${getItem}(OUTPUT);`,
        `		boolean canWork = fuel.${j.pick('isOf', 'is')}(${items}.COAL)`,
        `				&& (result.isEmpty() || result.${j.pick('isOf', 'is')}(${items}.DIAMOND) && result.getCount() < result.${j.pick('getMaxCount', 'getMaxStackSize')}());`,
        '		if (!canWork) {',
        '			progress = 0;',
        '			return;',
        '		}',
        '		progress++;',
        '		if (progress >= TIME) {',
        '			progress = 0;',
        `			fuel.${j.pick('decrement', 'shrink')}(1);`,
        `			items.${setItem}(OUTPUT, new ${stack}(${items}.DIAMOND, result.getCount() + 1));`,
        '		}',
        '	}',
        '',
        c.t('	/** Guarda las casillas al cerrar el mundo… */', '	/** Saves the slots when the world closes… */'),
        '	@Override',
        `	protected void ${save}(${output} output${provider}) {`,
        `		super.${save}(output${extra});`,
        `		${withSize}`,
        `		for (int i = 0; i < stacks.size(); i++) {\n			stacks.set(i, items.${getItem}(i));\n		}`,
        `		${helper}.${j.pick(views ? 'writeData' : 'writeNbt', 'saveAllItems')}(output, stacks${extra});`,
        '	}',
        '',
        c.t('	/** …y las recupera al abrirlo. */', '	/** …and brings them back when it opens. */'),
        '	@Override',
        `	${c.since('1.20.5') ? 'protected' : 'public'} void ${load}(${input} input${provider}) {`,
        `		super.${load}(input${extra});`,
        `		${withSize}`,
        `		${helper}.${j.pick(views ? 'readData' : 'readNbt', 'loadAllItems')}(input, stacks${extra});`,
        `		for (int i = 0; i < stacks.size(); i++) {\n			items.${setItem}(i, stacks.get(i));\n		}`,
        '	}',
        c.since('1.21.5') && lines(
            '',
            c.t('	/** Al romperla, suelta lo que tenía dentro. */', '	/** When broken, it drops what was inside. */'),
            '	@Override',
            `	public void ${j.pick('onBlockReplaced', 'preRemoveSideEffects')}(${pos} pos, ${state} state) {`,
            `		super.${j.pick('onBlockReplaced', 'preRemoveSideEffects')}(pos, state);`,
            `		if (${j.pick('world', 'level')} != null) {`,
            `			${j.use('world.Containers')}.${j.pick('spawn', 'dropContents')}(${j.pick('world', 'level')}, pos, items);`,
            '		}',
            '	}'),
        '}'));
}

/** Clase suelta, sin recursos: solo código. */
function codeOutput(c: Context, options: { folder: string; suffix: string; where?: 'main' | 'client'; statement?: string }, code: (j: JavaFile, className: string) => string): TemplateOutput {
    const client = options.where === 'client';
    const className = `${c.className}${options.suffix}`;
    const j = new JavaFile(c, `${c.layout.packageName}.${client ? 'client.' : ''}${options.folder}`);
    const open = javaPath(client ? c.layout.clientJava : c.layout.java, j.packageName, className);
    return {
        files: [{ path: open, content: j.build(code(j, className)) }],
        mergeJson: [],
        calls: options.where ? [{ where: options.where, className: `${j.packageName}.${className}`, statement: `${className}.${options.statement}` }] : [],
        open
    };
}

export function gameRule(c: Context, p: Platform): TemplateOutput {
    return codeOutput(c, { folder: 'event', suffix: 'Rule', where: 'main', statement: p.registration('main') }, (j, className) => {
        const register = p.blockBroken(j, className);
        return lines(
            doc(`${c.name}: ${c.t('al picar piedra, a veces sale un diamante.', 'mining stone sometimes gives a diamond.')}`, '',
                c.t('Cambia el juego sin añadir nada nuevo: escucha lo que pasa y reacciona.', 'Changes the game without adding anything new: it listens to what happens and reacts.')),
            `public final class ${className} {`,
            c.t('	/** De 0 (nunca) a 1 (siempre). */', '	/** From 0 (never) to 1 (always). */'),
            '	private static final float CHANCE = 0.10f;',
            '',
            `	private ${className}() {\n	}`,
            '',
            register,
            '',
            c.t('	/** Se ejecuta cada vez que un jugador rompe un bloque. */', '	/** Runs every time a player breaks a block. */'),
            `	private static void onBlockBroken(${j.use('world.level.Level')} level, ${j.use('world.entity.player.Player')} player, ${j.use('core.BlockPos')} pos, ${j.use('world.level.block.state.BlockState')} state) {`,
            `		if (level.${j.pick('isClient', 'isClientSide')}() || player.isCreative() || !state.${j.pick('isOf', 'is')}(${j.use('world.level.block.Blocks')}.STONE)) {`,
            '			return;',
            '		}',
            '		if (level.getRandom().nextFloat() < CHANCE) {',
            `			${j.use('world.level.block.Block')}.${j.pick('dropStack', 'popResource')}(level, pos, new ${j.use('world.item.ItemStack')}(${j.use('world.item.Items')}.DIAMOND));`,
            '		}',
            '	}',
            '}');
    });
}

/** Nombre completo de la clase con la que se dibuja en pantalla. */
function graphics(j: JavaFile): string {
    return j.add(j.c.mojang ? `net.minecraft.client.gui.${j.c.since('26') ? 'GuiGraphicsExtractor' : 'GuiGraphics'}` : 'net.minecraft.client.gui.DrawContext');
}

export function hud(c: Context, p: Platform): TemplateOutput {
    return codeOutput(c, { folder: 'hud', suffix: 'Hud', where: 'client', statement: p.registration('client') }, (j, className) => {
        const register = p.hud(j, className);
        const text = j.pick('drawText', c.since('26') ? 'text' : 'drawString');
        const block = j.pick('getBlockPos', 'blockPosition');
        return lines(
            doc(`${c.name}: ${c.t('muestra tus coordenadas en la esquina de la pantalla.', 'shows your coordinates in the corner of the screen.')}`),
            `public final class ${className} {`,
            `	private ${className}() {\n	}`,
            '',
            register,
            '',
            c.t('	/** Se ejecuta en cada fotograma: aquí solo se dibuja. */', '	/** Runs on every frame: only drawing belongs here. */'),
            `	private static void draw(${graphics(j)} graphics) {`,
            `		${j.use('client.Minecraft')} game = ${j.use('client.Minecraft')}.getInstance();`,
            '		if (game.player == null) {',
            '			return;',
            '		}',
            `		${j.use('core.BlockPos')} pos = game.player.${block}();`,
            '		String text = "X " + pos.getX() + "  Y " + pos.getY() + "  Z " + pos.getZ();',
            c.t('		// Posición en píxeles desde la esquina y color: opacidad, rojo, verde y azul.', '		// Position in pixels from the corner and colour: opacity, red, green and blue.'),
            `		graphics.${text}(game.${j.pick('textRenderer', 'font')}, text, 6, 6, 0xFFFFFFFF, true);`,
            '	}',
            '}');
    });
}

export function mixin(c: Context, p: Platform): TemplateOutput {
    const config = `${c.modId}.mixins.json`;
    const output = codeOutput(c, { folder: 'mixin', suffix: 'Mixin' }, (j, className) => {
        const player = j.use('world.entity.player.Player');
        const living = j.use('world.entity.LivingEntity');
        for (const name of ['Mixin', 'injection.At', 'injection.Inject', 'injection.callback.CallbackInfo']) {
            j.add(`org.spongepowered.asm.mixin.${name}`);
        }
        return lines(
            doc(`${c.name}: ${c.t('salto más alto, cambiando el código del propio juego.', 'higher jump, by changing the code of the game itself.')}`, '',
                c.t('Un mixin mete tu código dentro de una clase de Minecraft. Es lo más potente y lo más delicado:', 'A mixin puts your code inside a Minecraft class. It is the most powerful and most delicate tool:'),
                c.t('úsalo solo cuando no haya un evento que sirva. Al cambiarlo hay que reiniciar el juego.', 'use it only when no event does the job. The game must be restarted after changing it.')),
            `@Mixin(${living}.class)`,
            `public abstract class ${className} {`,
            c.t('	/** `TAIL`: justo al final del método original. */', '	/** `TAIL`: right at the end of the original method. */'),
            `	@Inject(method = "${j.pick('jump', 'jumpFromGround')}", at = @At("TAIL"))`,
            // Lleva el ID del mod: dos mods no deben añadir el mismo nombre a la misma clase.
            `	private void ${c.modId.replace(/\W/g, '_')}$${c.className.charAt(0).toLowerCase()}${c.className.slice(1)}(CallbackInfo info) {`,
            c.t('		// La clase es la de todos los seres vivos: aquí solo interesan los jugadores.', '		// The class is the one of every living being: only players matter here.'),
            `		if ((Object) this instanceof ${player} player) {`,
            `			player.${j.pick('setVelocity', 'setDeltaMovement')}(player.${j.pick('getVelocity', 'getDeltaMovement')}().add(0.0, 0.25, 0.0));`,
            '		}',
            '	}',
            '}');
    });
    const declared = p.mixins(config);
    // Forge trae un Mixin más antiguo: hasta la 1.20.6 solo conoce Java 17 y después, Java 21.
    const forge = c.loader === 'forge';
    const java = c.since('26') && !forge ? 25 : c.since(forge ? '1.21' : '1.20.5') ? 21 : 17;
    return {
        ...output,
        appendText: declared.appendText,
        mergeJson: [
            {
                path: `${c.layout.resources}/${config}`,
                value: {
                    required: true, minVersion: '0.8', package: `${c.layout.packageName}.mixin`, compatibilityLevel: `JAVA_${java}`,
                    mixins: [`${c.className}Mixin`], injectors: { defaultRequire: 1 }
                }
            },
            ...declared.mergeJson
        ]
    };
}

export function api(c: Context): TemplateOutput {
    return codeOutput(c, { folder: 'api', suffix: 'Api' }, (j, className) => {
        const list = j.add('java.util.List');
        const concurrent = j.add('java.util.concurrent.CopyOnWriteArrayList');
        return lines(
            doc(`${c.name}: ${c.t('la puerta por la que otros mods usan el tuyo.', 'the door through which other mods use yours.')}`, '',
                c.t('Otro mod se apunta para enterarse de lo que pasa:', 'Another mod signs up to hear what happens:'),
                `<pre>${className}.register(message -> System.out.println(message));</pre>`,
                c.t('Y el tuyo avisa a todos los apuntados:', 'And yours tells everyone who signed up:'),
                `<pre>${className}.publish("${c.t('¡hola!', 'hello!')}");</pre>`,
                c.t('Intenta no cambiar lo que es público: los mods que lo usen dejarían de funcionar.', 'Try not to change what is public: mods that use it would stop working.')),
            `public final class ${className} {`,
            c.t('	/** Lo que tiene que saber hacer quien se apunta. */', '	/** What whoever signs up must know how to do. */'),
            '	@FunctionalInterface',
            '	public interface Listener {\n		void onMessage(String message);\n	}',
            '',
            `	private static final ${list}<Listener> LISTENERS = new ${concurrent}<>();`,
            '',
            `	private ${className}() {\n	}`,
            '',
            '	public static void register(Listener listener) {\n		LISTENERS.add(listener);\n	}',
            '',
            '	public static void publish(String message) {\n		LISTENERS.forEach(listener -> listener.onMessage(message));\n	}',
            '}');
    });
}
