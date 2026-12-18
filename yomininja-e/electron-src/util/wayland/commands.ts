import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

// Running the desktop's command line tools (compositor IPC, screenshot tools, gdbus)

export function runCommand( command: string, args: string[], timeout = 4000 ): Promise< string > {
    return new Promise( ( resolve, reject ) => {
        execFile(
            command,
            args,
            { timeout, maxBuffer: 16 * 1024 * 1024 },
            ( error, stdout ) => {
                if ( error ) return reject( error );
                resolve( stdout.toString() );
            }
        );
    });
}

const commandCache = new Map< string, boolean >();

export function commandExists( command: string ): boolean {

    const cached = commandCache.get( command );
    if ( cached !== undefined ) return cached;

    const found = ( process.env.PATH || '' )
        .split( path.delimiter )
        .filter( Boolean )
        .some( dir => {
            try {
                fs.accessSync( path.join( dir, command ), fs.constants.X_OK );
                return true;
            } catch {
                return false;
            }
        });

    commandCache.set( command, found );
    return found;
}
