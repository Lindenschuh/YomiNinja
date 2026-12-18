import { exec } from "child_process";
import { app } from "electron";

export const isMacOS = process.platform === 'darwin';
export const isLinux = process.platform === 'linux';
export const isWindows = process.platform === 'win32';
export let httpCliTool: 'wget' | 'curl' = 'wget';
export let httpServerPort = 10_010;
export let desktopEnvironment: string | undefined;

/**
 * True when the desktop session runs on Wayland, regardless of whether Electron itself
 * runs as a native Wayland client or through XWayland.
 * In both cases global input grabbing and direct screen reading are not possible.
 */
export const isWaylandSession = (
    process.platform === 'linux' &&
    (
        Boolean( process.env.WAYLAND_DISPLAY ) ||
        process.env.XDG_SESSION_TYPE === 'wayland'
    )
);

/** Kept for compatibility. Same as `isWaylandSession`. */
export const isWaylandDisplay = isWaylandSession;

/**
 * True when Electron runs as a native Wayland client (Ozone/Wayland).
 * In this mode windows can't position themselves and "always on top" isn't available.
 * When false on a Wayland session, Electron runs through XWayland.
 */
export const isNativeWayland = isWaylandSession && detectNativeWayland();

function detectNativeWayland(): boolean {

    const getSwitch = ( name: string ): string => {
        try {
            return app?.commandLine?.getSwitchValue( name ) || '';
        } catch {
            return '';
        }
    };

    const platform = getSwitch('ozone-platform');
    if ( platform )
        return platform === 'wayland';

    const electronMajor = Number( process.versions.electron?.split('.')[0] ) || 0;

    // Electron 38+ picks the platform automatically by default
    const hint = (
        getSwitch('ozone-platform-hint') ||
        process.env.ELECTRON_OZONE_PLATFORM_HINT ||
        ( electronMajor >= 38 ? 'auto' : 'x11' )
    );

    return hint === 'wayland' || hint === 'auto';
}


export async function detectHttpCliToolCmd() {

    const curlCommand = `curl -o- http://localhost:${httpServerPort}`;
    const wgetCommand = `wget -qO- http://localhost:${httpServerPort}`;

    const testCommand = async ( command: string ) => {
        return new Promise( ( resolve, reject ) => {

            exec( command, ( error, stdout, stderr ) => {

                if ( error )
                    return resolve(false);

                resolve(true);
            });
        });
    }

    const curlAvailable = await testCommand( curlCommand );
    const wgetAvailable = await testCommand( wgetCommand );

    if ( curlAvailable )
        httpCliTool = 'curl';

    else if ( wgetAvailable )
        httpCliTool = 'wget';
}

export function setHttpServerPort( port: number ) {
    httpServerPort = port;
}

async function getDesktopEnvironment(): Promise<string | undefined> {
    const command = 'echo $XDG_CURRENT_DESKTOP';

    return new Promise( ( resolve, reject ) => {

        exec( command, ( error, stdout, stderr ) => {

            if ( error ) {
                console.error(`Error executing "${command}": ${stderr}`);
                return resolve(undefined);
            }
            
            const output = stdout.trim().replace( '\n', '' );

            resolve( output );
        });
    });
}

getDesktopEnvironment()
    .then( result => { 
        desktopEnvironment = result;
    });