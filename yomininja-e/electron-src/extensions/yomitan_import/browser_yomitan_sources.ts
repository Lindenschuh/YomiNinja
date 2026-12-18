import fs from 'fs';
import os from 'os';
import path from 'path';

// Finds Yomitan installations in Chromium-based browsers, so its settings and
// dictionaries can be imported into YomiNinja's Yomitan.

export type BrowserDefinition = {
    name: string;
    // Browser data directories ("User Data"), relative to the platform base dir
    userDataDirs: string[];
    // Executables: absolute paths, or names looked up in PATH
    executables: string[];
};

export type BrowserYomitanSource = {
    id: string; // Stable identifier for the UI
    browserName: string;
    browserExecutable: string;
    userDataDir: string;
    profileDirName: string; // e.g. "Default", "Profile 1"
    profileName: string; // Display name from "Local State"
    extensionId: string;
    extensionVersion: string;
    extensionName: string;
    extensionPath: string;
    // Unpacked (developer mode) installations are identified by their path, not by a manifest key
    isUnpacked: boolean;
    dictionaryDataBytes: number;
};

function linuxBrowsers(): BrowserDefinition[] {
    return [
        { name: 'Vivaldi', userDataDirs: [ 'vivaldi', 'vivaldi-snapshot' ], executables: [ 'vivaldi', 'vivaldi-stable', 'vivaldi-snapshot', '/opt/vivaldi/vivaldi' ] },
        { name: 'Google Chrome', userDataDirs: [ 'google-chrome', 'google-chrome-beta', 'google-chrome-unstable' ], executables: [ 'google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'google-chrome-unstable' ] },
        { name: 'Chromium', userDataDirs: [ 'chromium' ], executables: [ 'chromium', 'chromium-browser' ] },
        { name: 'Brave', userDataDirs: [ 'BraveSoftware/Brave-Browser' ], executables: [ 'brave', 'brave-browser', 'brave-browser-stable' ] },
        { name: 'Microsoft Edge', userDataDirs: [ 'microsoft-edge', 'microsoft-edge-beta', 'microsoft-edge-dev' ], executables: [ 'microsoft-edge', 'microsoft-edge-stable', 'microsoft-edge-beta', 'microsoft-edge-dev' ] },
        { name: 'Opera', userDataDirs: [ 'opera' ], executables: [ 'opera' ] },
    ];
}

function windowsBrowsers(): BrowserDefinition[] {
    const programFiles = [
        process.env['ProgramFiles'],
        process.env['ProgramFiles(x86)'],
        process.env['LOCALAPPDATA'],
    ].filter( Boolean ) as string[];

    const inProgramDirs = ( relative: string ) =>
        programFiles.map( dir => path.join( dir, relative ) );

    return [
        { name: 'Vivaldi', userDataDirs: [ 'Vivaldi/User Data' ], executables: inProgramDirs( 'Vivaldi/Application/vivaldi.exe' ) },
        { name: 'Google Chrome', userDataDirs: [ 'Google/Chrome/User Data' ], executables: inProgramDirs( 'Google/Chrome/Application/chrome.exe' ) },
        { name: 'Chromium', userDataDirs: [ 'Chromium/User Data' ], executables: inProgramDirs( 'Chromium/Application/chrome.exe' ) },
        { name: 'Brave', userDataDirs: [ 'BraveSoftware/Brave-Browser/User Data' ], executables: inProgramDirs( 'BraveSoftware/Brave-Browser/Application/brave.exe' ) },
        { name: 'Microsoft Edge', userDataDirs: [ 'Microsoft/Edge/User Data' ], executables: inProgramDirs( 'Microsoft/Edge/Application/msedge.exe' ) },
    ];
}

function macBrowsers(): BrowserDefinition[] {
    return [
        { name: 'Vivaldi', userDataDirs: [ 'Vivaldi' ], executables: [ '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi' ] },
        { name: 'Google Chrome', userDataDirs: [ 'Google/Chrome' ], executables: [ '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ] },
        { name: 'Chromium', userDataDirs: [ 'Chromium' ], executables: [ '/Applications/Chromium.app/Contents/MacOS/Chromium' ] },
        { name: 'Brave', userDataDirs: [ 'BraveSoftware/Brave-Browser' ], executables: [ '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' ] },
        { name: 'Microsoft Edge', userDataDirs: [ 'Microsoft Edge' ], executables: [ '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' ] },
    ];
}

function platformBaseDir( platform: NodeJS.Platform, homeDir: string ): string {
    if ( platform === 'win32' )
        return process.env['LOCALAPPDATA'] || path.join( homeDir, 'AppData/Local' );
    if ( platform === 'darwin' )
        return path.join( homeDir, 'Library/Application Support' );
    return process.env['XDG_CONFIG_HOME'] || path.join( homeDir, '.config' );
}

export function knownBrowsers( platform: NodeJS.Platform = process.platform ): BrowserDefinition[] {
    if ( platform === 'win32' ) return windowsBrowsers();
    if ( platform === 'darwin' ) return macBrowsers();
    return linuxBrowsers();
}

export function findExecutable( candidates: string[], envPath = process.env.PATH || '' ): string | undefined {

    for ( const candidate of candidates ) {

        if ( path.isAbsolute( candidate ) ) {
            if ( isExecutableFile( candidate ) ) return candidate;
            continue;
        }

        for ( const dir of envPath.split( path.delimiter ) ) {
            if ( !dir ) continue;
            const fullPath = path.join( dir, candidate );
            if ( isExecutableFile( fullPath ) ) return fullPath;
        }
    }
}

function isExecutableFile( filePath: string ): boolean {
    try {
        const stat = fs.statSync( filePath );
        if ( !stat.isFile() ) return false;
        if ( process.platform === 'win32' ) return true;
        fs.accessSync( filePath, fs.constants.X_OK );
        return true;
    } catch {
        return false;
    }
}

function readJson( filePath: string ): any {
    try {
        return JSON.parse( fs.readFileSync( filePath, 'utf8' ) );
    } catch {
        return undefined;
    }
}

// Resolves "__MSG_name__" placeholders with the extension's default locale
export function resolveManifestName( extensionPath: string, manifest: any ): string {

    const name: string = manifest?.name || '';
    const match = name.match( /^__MSG_(.+)__$/ );

    if ( !match ) return name;

    const locale = manifest?.default_locale || 'en';
    const messages = readJson( path.join( extensionPath, '_locales', locale, 'messages.json' ) );

    if ( !messages ) return name;

    const key = Object.keys( messages )
        .find( item => item.toLowerCase() === match[1].toLowerCase() );

    return key ? messages[key]?.message || name : name;
}

export function isYomitanManifest( extensionPath: string, manifest: any ): boolean {
    return resolveManifestName( extensionPath, manifest )
        .toLowerCase()
        .includes( 'yomitan' );
}

function compareVersions( a: string, b: string ): number {
    const partsA = a.split( /[._]/ ).map( Number );
    const partsB = b.split( /[._]/ ).map( Number );
    for ( let i = 0; i < Math.max( partsA.length, partsB.length ); i++ ) {
        const diff = ( partsA[i] || 0 ) - ( partsB[i] || 0 );
        if ( diff !== 0 ) return diff;
    }
    return 0;
}

// Web Store installs live in "Extensions/<id>/<version>_0"
function findStoreInstalledYomitan( profileDir: string ): { id: string, path: string, manifest: any }[] {

    const extensionsDir = path.join( profileDir, 'Extensions' );
    const results: { id: string, path: string, manifest: any }[] = [];

    let ids: string[] = [];
    try {
        ids = fs.readdirSync( extensionsDir );
    } catch {
        return results;
    }

    for ( const id of ids ) {

        let versionDirs: string[] = [];
        try {
            versionDirs = fs.readdirSync( path.join( extensionsDir, id ) );
        } catch {
            continue;
        }

        const newestVersionDir = versionDirs
            .filter( dir => fs.existsSync( path.join( extensionsDir, id, dir, 'manifest.json' ) ) )
            .sort( compareVersions )
            .pop();

        if ( !newestVersionDir ) continue;

        const extensionPath = path.join( extensionsDir, id, newestVersionDir );
        const manifest = readJson( path.join( extensionPath, 'manifest.json' ) );

        if ( manifest && isYomitanManifest( extensionPath, manifest ) )
            results.push({ id, path: extensionPath, manifest });
    }

    return results;
}

// Unpacked (developer mode) installs are listed in the profile preferences with an absolute path
function findUnpackedYomitan( profileDir: string ): { id: string, path: string, manifest: any }[] {

    const results: { id: string, path: string, manifest: any }[] = [];

    for ( const prefsFile of [ 'Secure Preferences', 'Preferences' ] ) {

        const settings = readJson( path.join( profileDir, prefsFile ) )?.extensions?.settings;
        if ( !settings || typeof settings !== 'object' ) continue;

        for ( const [ id, entry ] of Object.entries< any >( settings ) ) {

            const extensionPath = entry?.path;

            if (
                typeof extensionPath !== 'string' ||
                !path.isAbsolute( extensionPath ) ||
                results.some( item => item.id === id )
            )
                continue;

            const manifest = readJson( path.join( extensionPath, 'manifest.json' ) );

            if ( manifest && isYomitanManifest( extensionPath, manifest ) )
                results.push({ id, path: extensionPath, manifest });
        }
    }

    return results;
}

export function directorySize( dirPath: string ): number {
    let total = 0;
    let entries: fs.Dirent[] = [];
    try {
        entries = fs.readdirSync( dirPath, { withFileTypes: true } );
    } catch {
        return 0;
    }
    for ( const entry of entries ) {
        const entryPath = path.join( dirPath, entry.name );
        try {
            if ( entry.isDirectory() ) total += directorySize( entryPath );
            else if ( entry.isFile() ) total += fs.statSync( entryPath ).size;
        } catch {}
    }
    return total;
}

export function extensionIndexedDbDirs( profileDir: string, extensionId: string ): string[] {
    const base = path.join( profileDir, 'IndexedDB', `chrome-extension_${extensionId}_0.indexeddb` );
    return [ `${base}.leveldb`, `${base}.blob` ];
}

function profileDisplayNames( userDataDir: string ): Record< string, string > {
    const infoCache = readJson( path.join( userDataDir, 'Local State' ) )?.profile?.info_cache;
    const names: Record< string, string > = {};
    if ( !infoCache ) return names;
    for ( const [ dirName, info ] of Object.entries< any >( infoCache ) )
        names[ dirName ] = info?.name || dirName;
    return names;
}

export function findBrowserYomitanSources(
    input: {
        platform?: NodeJS.Platform;
        homeDir?: string;
        envPath?: string;
        browsers?: BrowserDefinition[];
    } = {}
): BrowserYomitanSource[] {

    const platform = input.platform || process.platform;
    const homeDir = input.homeDir || os.homedir();
    const baseDir = platformBaseDir( platform, homeDir );
    const sources: BrowserYomitanSource[] = [];

    for ( const browser of input.browsers || knownBrowsers( platform ) ) {

        const executable = findExecutable( browser.executables, input.envPath );

        for ( const relativeUserDataDir of browser.userDataDirs ) {

            const userDataDir = path.join( baseDir, relativeUserDataDir );
            if ( !fs.existsSync( userDataDir ) ) continue;

            const displayNames = profileDisplayNames( userDataDir );

            let profileDirNames: string[] = [];
            try {
                profileDirNames = fs.readdirSync( userDataDir )
                    .filter( name => name === 'Default' || /^Profile \d+$/.test( name ) );
            } catch {
                continue;
            }

            // Opera keeps its only profile directly in the data directory
            if ( fs.existsSync( path.join( userDataDir, 'Extensions' ) ) )
                profileDirNames.push( '' );

            for ( const profileDirName of profileDirNames ) {

                const profileDir = path.join( userDataDir, profileDirName );

                const found = [
                    ...findStoreInstalledYomitan( profileDir ).map( item => ({ ...item, isUnpacked: false }) ),
                    ...findUnpackedYomitan( profileDir ).map( item => ({ ...item, isUnpacked: true }) ),
                ];

                for ( const item of found ) {

                    // Without the browser binary the data can't be exported
                    if ( !executable ) continue;

                    const dictionaryDataBytes = extensionIndexedDbDirs( profileDir, item.id )
                        .reduce( ( sum, dir ) => sum + directorySize( dir ), 0 );

                    sources.push({
                        id: `${userDataDir}|${profileDirName}|${item.id}`,
                        browserName: browser.name,
                        browserExecutable: executable,
                        userDataDir,
                        profileDirName,
                        profileName: displayNames[ profileDirName ] || profileDirName || 'Default',
                        extensionId: item.id,
                        extensionVersion: item.manifest?.version || '',
                        extensionName: resolveManifestName( item.path, item.manifest ),
                        extensionPath: item.path,
                        isUnpacked: item.isUnpacked,
                        dictionaryDataBytes,
                    });
                }
            }
        }
    }

    return sources;
}
