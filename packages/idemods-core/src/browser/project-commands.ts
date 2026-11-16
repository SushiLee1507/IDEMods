import { Command } from '@theia/core/lib/common/command';

export const IdeModsProjectCommands = {
    NEW_MOD: Command.toLocalizedCommand({ id: 'idemods.project.new', category: 'IDEMods', label: 'New mod…' }, 'idemods/command/newMod'),
    CHANGE_VERSION: Command.toLocalizedCommand(
        { id: 'idemods.project.changeVersion', category: 'IDEMods', label: 'Change Minecraft version…' }, 'idemods/command/changeVersion'),
    CHANGE_LOADER: Command.toLocalizedCommand(
        { id: 'idemods.project.changeLoader', category: 'IDEMods', label: 'Change loader…' }, 'idemods/command/changeLoader')
};
