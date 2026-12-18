/*
 * KWin scripting (KDE Plasma), through KWin's D-Bus interface.
 *
 * Wayland doesn't let apps inspect, move or activate windows, but KWin scripts can, and they
 * work the same for native Wayland and XWayland windows.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runCommand } from './commands';

export function callKWin( objectPath: string, method: string, ...args: string[] ): Promise< string > {
    return runCommand( 'gdbus', [
        'call', '--session', '--dest', 'org.kde.KWin',
        '--object-path', objectPath, '--method', method, ...args
    ]);
}

export function unloadKWinScript( pluginName: string ): Promise< void > {
    return callKWin( '/Scripting', 'org.kde.kwin.Scripting.unloadScript', pluginName )
        .then( () => {}, () => {} );
}

/** For process exit, when asynchronous calls would not complete. */
export function unloadKWinScriptSync( pluginName: string ) {
    try {
        execFileSync( 'gdbus', [
            'call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting',
            '--method', 'org.kde.kwin.Scripting.unloadScript', pluginName
        ], { timeout: 2000 });
    } catch {}
}

/**
 * Loads and starts a script under `pluginName`. It keeps running until it's unloaded
 * (scripts that only run code once can be unloaded right after).
 * Returns the temporary script file, which can be deleted once the script is unloaded.
 */
export async function loadKWinScript( script: string, pluginName: string ): Promise< string > {

    const scriptPath = path.join( os.tmpdir(), `${pluginName}_${process.pid}.js` );
    await fs.promises.writeFile( scriptPath, script );

    try {
        const reply = await callKWin( '/Scripting', 'org.kde.kwin.Scripting.loadScript', scriptPath, pluginName );
        const scriptId = reply.match( /-?\d+/ )?.[0];
        if ( !scriptId || Number( scriptId ) < 0 )
            throw new Error(`KWin refused the script (${reply.trim()})`);

        await callKWin( `/Scripting/Script${scriptId}`, 'org.kde.kwin.Script.run' );
    }
    catch ( error ) {
        fs.promises.unlink( scriptPath ).catch( () => {} );
        throw error;
    }

    return scriptPath;
}

/**
 * Runs short scripts one at a time: KWin refuses a second script with the same name, and
 * unloading by name would remove another call's script while it's still running.
 */
export class KWinScriptRunner {

    private queue: Promise< void > = Promise.resolve();
    private counter = 0;

    run( script: string ): Promise< void > {
        const result = this.queue.then( () => this.runNow( script ) );
        this.queue = result.catch( () => {} );
        return result;
    }

    private async runNow( script: string ) {
        const pluginName = `yomininja_${process.pid}_${++this.counter}`;
        let scriptPath: string | undefined;
        try {
            scriptPath = await loadKWinScript( script, pluginName );
        } finally {
            await unloadKWinScript( pluginName );
            if ( scriptPath )
                fs.promises.unlink( scriptPath ).catch( () => {} );
        }
    }
}
