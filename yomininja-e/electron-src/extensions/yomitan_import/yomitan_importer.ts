import { BrowserWindow } from 'electron';
import fs from 'fs';
import path from 'path';
import sanitize from 'sanitize-filename';
import { copyDirectory } from './browser_yomitan_exporter';
import { isYomitanManifest, resolveManifestName } from './browser_yomitan_sources';

// Imports an exported Yomitan (settings and dictionary collection) into the
// Yomitan extension running inside YomiNinja.

const sleep = ( ms: number ) => new Promise( resolve => setTimeout( resolve, ms ) );

function readManifest( extensionPath: string ): any {
    try {
        return JSON.parse( fs.readFileSync( path.join( extensionPath, 'manifest.json' ), 'utf8' ) );
    } catch {
        return undefined;
    }
}

// Same folder naming as zip installs: "<author>.<name>"
export function extensionFolderName( manifest: any, name: string ): string {
    const author = typeof manifest?.author === 'string' ?
        manifest.author :
        manifest?.author?.email;
    return sanitize( `${author}.${name}` );
}

export function findInstalledYomitanDirs( extensionsDir: string ): string[] {
    let entries: fs.Dirent[] = [];
    try {
        entries = fs.readdirSync( extensionsDir, { withFileTypes: true } );
    } catch {
        return [];
    }
    return entries
        .filter( entry => entry.isDirectory() )
        .map( entry => path.join( extensionsDir, entry.name ) )
        .filter( dir => {
            const manifest = readManifest( dir );
            return manifest && isYomitanManifest( dir, manifest );
        });
}

function moveDirectory( from: string, to: string ) {
    fs.mkdirSync( path.dirname( to ), { recursive: true } );
    try {
        fs.renameSync( from, to );
    } catch {
        copyDirectory( from, to );
        fs.rmSync( from, { recursive: true, force: true } );
    }
}

// Replaces YomiNinja's Yomitan with the browser's version, so the imported
// settings and database match the code that reads them.
// Previous Yomitan folders are moved out of the extensions directory (it loads every folder in it).
export function installYomitanExtension(
    input: {
        sourceExtensionPath: string;
        extensionsDir: string;
        backupDir: string;
    }
): { extensionPath: string, backups: string[] } {

    const previous = findInstalledYomitanDirs( input.extensionsDir );

    // Reusing the folder keeps the extension id (Electron derives it from the path)
    const sourceManifest = readManifest( input.sourceExtensionPath );
    if ( !sourceManifest )
        throw new Error( `No extension manifest in ${input.sourceExtensionPath}` );

    const folderName = previous.length > 0 ?
        path.basename( previous[0] ) :
        extensionFolderName( sourceManifest, resolveManifestName( input.sourceExtensionPath, sourceManifest ) );

    const backups: string[] = [];
    for ( const dir of previous ) {
        const backupPath = path.join( input.backupDir, path.basename( dir ) );
        moveDirectory( dir, backupPath );
        backups.push( backupPath );
    }

    const extensionPath = path.join( input.extensionsDir, folderName );

    try {
        copyDirectory( input.sourceExtensionPath, extensionPath, name => name === '_metadata' );

        // Without the Web Store key, the id stays tied to the folder, like other YomiNinja extensions
        const manifestPath = path.join( extensionPath, 'manifest.json' );
        const manifest = readManifest( extensionPath );
        delete manifest.key;
        delete manifest.update_url;
        fs.writeFileSync( manifestPath, JSON.stringify( manifest, null, '\t' ) );
    }
    catch ( error ) {
        // Put the previous installation back
        fs.rmSync( extensionPath, { recursive: true, force: true } );
        for ( const backupPath of backups )
            moveDirectory( backupPath, path.join( input.extensionsDir, path.basename( backupPath ) ) );
        throw error;
    }

    return { extensionPath, backups };
}

async function waitFor< T >(
    check: () => Promise< T | undefined | null | false >,
    timeoutMs: number,
    description: string,
    intervalMs = 500
): Promise< T > {
    const deadline = Date.now() + timeoutMs;
    while ( Date.now() < deadline ) {
        const result = await check();
        if ( result ) return result;
        await sleep( intervalMs );
    }
    throw new Error( `Timed out waiting for ${description}` );
}

// Runs Yomitan's own "Import dictionary collection" and applies the settings,
// in a hidden Yomitan settings page
export async function importIntoYomitan(
    input: {
        extensionId: string;
        dictionaryFile: string;
        options: any;
        onProgress?: ( message: string ) => void;
    }
): Promise< void > {

    const progress = input.onProgress || ( () => {} );

    const window = new BrowserWindow({
        show: false,
        width: 1200,
        height: 800,
        webPreferences: {
            sandbox: true,
            nodeIntegration: false,
            contextIsolation: false,
            backgroundThrottling: false,
        }
    });

    const { webContents } = window;
    const run = < T = any >( code: string ): Promise< T > => webContents.executeJavaScript( code, true );

    try {
        progress( 'Opening Yomitan…' );

        // The load can report an aborted navigation while the page still opens; the check below decides
        await window.loadURL( `chrome-extension://${input.extensionId}/settings.html` )
            .catch( error => console.warn( '[yomitan import] settings page:', error?.message ) );

        await waitFor(
            () => run< boolean >( `document.documentElement.dataset.loaded === 'true'` ).catch( () => false ),
            60_000,
            'the Yomitan settings page'
        );

        progress( 'Importing dictionaries…' );

        webContents.debugger.attach( '1.3' );
        try {
            const { root } = await webContents.debugger.sendCommand( 'DOM.getDocument' );
            const { nodeId } = await webContents.debugger.sendCommand( 'DOM.querySelector', {
                nodeId: root.nodeId,
                selector: '#settings-import-db',
            });
            if ( !nodeId )
                throw new Error( 'This Yomitan version has no dictionary collection import' );

            await webContents.debugger.sendCommand( 'DOM.setFileInputFiles', {
                nodeId,
                files: [ input.dictionaryFile ],
            });
        } finally {
            webContents.debugger.detach();
        }

        type ImportState = { done: boolean, failed: boolean, message: string };

        let lastMessage = '';
        await waitFor< ImportState >(
            async () => {
                const state = await run< ImportState >( `(() => {
                    const report = document.querySelector('#db-ops-progress-report');
                    const error = document.querySelector('#db-ops-error-report');
                    const message = report ? report.textContent.trim() : '';
                    const failed = !!error && error.style.display !== 'none' && error.textContent.trim() !== '';
                    return { done: message.startsWith('Done importing'), failed, message: failed ? error.textContent.trim() : message };
                })()` );

                if ( state.failed )
                    throw new Error( `Yomitan could not import the dictionaries: ${state.message}` );

                // The report element starts with placeholder text
                if ( state.message && state.message !== lastMessage && state.message !== 'Placeholder text.' ) {
                    lastMessage = state.message;
                    if ( !state.done ) progress( state.message );
                }

                return state.done ? state : undefined;
            },
            2 * 60 * 60_000,
            'the dictionary import',
            1000
        );

        progress( 'Applying Yomitan settings…' );

        const response = await run< { result?: any, error?: any } >( `new Promise((resolve) => {
            chrome.runtime.sendMessage(
                { action: 'setAllSettings', params: { value: ${JSON.stringify( input.options )}, source: 'yomininja-browser-import' } },
                (response) => resolve(chrome.runtime.lastError ? { error: { message: chrome.runtime.lastError.message } } : (response || {}))
            );
        })` );

        if ( response?.error )
            throw new Error( `Yomitan rejected the imported settings: ${response.error.message || JSON.stringify( response.error )}` );
    }
    finally {
        if ( !window.isDestroyed() )
            window.destroy();
    }
}
