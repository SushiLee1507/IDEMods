import { Command } from '@theia/core/lib/common/command';

export const IdeModsProjectCommands = {
    QUICK_ACCESS: Command.toLocalizedCommand({ id: 'idemods.project.quickAccess', category: 'IDEMods', label: 'Quick access…' }, 'idemods/command/quickAccess'),
    NEW_MOD: Command.toLocalizedCommand({ id: 'idemods.project.new', category: 'IDEMods', label: 'New mod…' }, 'idemods/command/newMod'),
    CHANGE_VERSION: Command.toLocalizedCommand(
        { id: 'idemods.project.changeVersion', category: 'IDEMods', label: 'Change Minecraft version…' }, 'idemods/command/changeVersion'),
    LIBRARIES: Command.toLocalizedCommand({ id: 'idemods.project.libraries', category: 'IDEMods', label: 'Libraries…' }, 'idemods/command/libraries'),
    CHANGE_LOADER: Command.toLocalizedCommand(
        { id: 'idemods.project.changeLoader', category: 'IDEMods', label: 'Change loader…' }, 'idemods/command/changeLoader')
};

export const IdeModsGameCommands = {
    RUN: Command.toLocalizedCommand({ id: 'idemods.game.run', category: 'IDEMods', label: 'Run Minecraft with the mod' }, 'idemods/command/run'),
    DEBUG: Command.toLocalizedCommand({ id: 'idemods.game.debug', category: 'IDEMods', label: 'Debug Minecraft with the mod' }, 'idemods/command/debug'),
    APPLY_CHANGES: Command.toLocalizedCommand(
        { id: 'idemods.game.applyChanges', category: 'IDEMods', label: 'Apply changes without restarting' }, 'idemods/command/applyChanges'),
    STOP: Command.toLocalizedCommand({ id: 'idemods.game.stop', category: 'IDEMods', label: 'Stop Minecraft' }, 'idemods/command/stop'),
    BUILD: Command.toLocalizedCommand({ id: 'idemods.game.build', category: 'IDEMods', label: 'Build .jar' }, 'idemods/command/build'),
    SHOW_LOGS: Command.toLocalizedCommand({ id: 'idemods.game.showLogs', category: 'IDEMods', label: 'Show game log' }, 'idemods/command/showLogs')
};
