import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { CdpPipeClient } from './cdp_pipe_client';
import { BrowserYomitanSource, extensionIndexedDbDirs } from './browser_yomitan_sources';

// Exports Yomitan's settings and dictionary collection from a Chromium-based browser.
// The browser runs headless on a copy of Yomitan's storage, so the user's running
// browser and profile are never touched.

export type YomitanExport = {
    options: any;
    dictionaryFile: string;
    dictionaryFileBytes: number;
};

export type ExportProgress = ( message: string ) => void;

const sleep = ( ms: number ) => new Promise( resolve => setTimeout( resolve, ms ) );

export function copyDirectory( from: string, to: string, skip: ( name: string ) => boolean = () => false ) {
    fs.mkdirSync( to, { recursive: true } );
    for ( const entry of fs.readdirSync( from, { withFileTypes: true } ) ) {
        if ( skip( entry.name ) ) continue;
        const source = path.join( from, entry.name );
        const target = path.join( to, entry.name );
        if ( entry.isDirectory() )
            copyDirectory( source, target, skip );
        else if ( entry.isFile() )
            fs.copyFileSync( source, target );
    }
}

// Copies only Yomitan's own storage into a fresh browser profile
export function snapshotYomitanStorage( source: BrowserYomitanSource, browserProfileRoot: string ) {

    const sourceProfile = path.join( source.userDataDir, source.profileDirName );
    const targetProfile = path.join( browserProfileRoot, 'Default' );
    const isLockFile = ( name: string ) => name === 'LOCK';

    const storageDirs = [
        path.join( 'Local Extension Settings', source.extensionId ),
        ...extensionIndexedDbDirs( '', source.extensionId ),
    ];

    for ( const relativeDir of storageDirs ) {
        const from = path.join( sourceProfile, relativeDir );
        if ( fs.existsSync( from ) )
            copyDirectory( from, path.join( targetProfile, relativeDir ), isLockFile );
    }
}

export function buildHeadlessBrowserArgs( input: { profileRoot: string, extensionPath: string } ): string[] {
    return [
        '--headless=new',
        `--user-data-dir=${input.profileRoot}`,
        '--remote-debugging-pipe',
        '--enable-unsafe-extension-debugging',
        `--load-extension=${input.extensionPath}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--disable-background-networking',
        '--disable-component-update',
        'about:blank',
    ];
}

type TargetInfo = { targetId: string, type: string, url: string };

async function findExtensionTarget(
    cdp: CdpPipeClient,
    extensionId: string,
    types: string[],
    timeoutMs: number
): Promise< TargetInfo | undefined > {

    const deadline = Date.now() + timeoutMs;
    const prefix = `chrome-extension://${extensionId}/`;

    while ( Date.now() < deadline ) {
        const { targetInfos } = await cdp.send< { targetInfos: TargetInfo[] } >( 'Target.getTargets' );
        const target = targetInfos.find( item => item.url.startsWith( prefix ) && types.includes( item.type ) );
        if ( target ) return target;
        await sleep( 500 );
    }
}

async function evaluate( cdp: CdpPipeClient, sessionId: string, expression: string, returnByValue: boolean, timeoutMs = 60_000 ) {

    const response = await cdp.send( 'Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue,
    }, sessionId, timeoutMs );

    if ( response.exceptionDetails ) {
        const description = response.exceptionDetails.exception?.description ||
            response.exceptionDetails.text;
        throw new Error( `Yomitan export failed: ${description}` );
    }

    return response.result;
}

async function waitForExit( child: ChildProcess, timeoutMs: number ): Promise< boolean > {
    if ( child.exitCode !== null || child.signalCode !== null ) return true;
    return Promise.race([
        new Promise< boolean >( resolve => child.once( 'exit', () => resolve( true ) ) ),
        sleep( timeoutMs ).then( () => false ),
    ]);
}

export async function exportYomitanFromBrowser(
    input: {
        source: BrowserYomitanSource;
        workDir: string;
        onProgress?: ExportProgress;
    }
): Promise< YomitanExport > {

    const { source, workDir } = input;
    const progress = input.onProgress || ( () => {} );

    const profileRoot = path.join( workDir, 'browser-profile' );
    const dictionaryFile = path.join( workDir, 'yomitan-dictionaries.json' );

    progress( `Copying Yomitan data from ${source.browserName}…` );
    snapshotYomitanStorage( source, profileRoot );

    // Web Store installs carry a manifest key, so a copy keeps the extension id.
    // Unpacked installs get their id from the path, so they are loaded in place.
    let extensionPath = source.extensionPath;
    if ( !source.isUnpacked ) {
        extensionPath = path.join( workDir, 'browser-extension' );
        copyDirectory( source.extensionPath, extensionPath, name => name === '_metadata' );
    }

    progress( `Starting ${source.browserName} in the background…` );

    const child = spawn(
        source.browserExecutable,
        buildHeadlessBrowserArgs({ profileRoot, extensionPath }),
        { stdio: [ 'ignore', 'ignore', 'pipe', 'pipe', 'pipe' ] }
    );

    let stderrTail = '';
    child.stderr?.on( 'data', ( chunk: Buffer ) => {
        stderrTail = ( stderrTail + chunk.toString() ).slice( -2000 );
    });

    const spawnError = new Promise< never >( ( _, reject ) => {
        child.once( 'error', error => reject( error ) );
    });

    try {
        const cdp = CdpPipeClient.fromProcess( child );

        await Promise.race([ cdp.send( 'Browser.getVersion' ), spawnError ]);

        let page = await findExtensionTarget( cdp, source.extensionId, [ 'page', 'background_page' ], 8_000 );

        if ( !page ) {
            // Google Chrome 137+ ignores --load-extension
            await cdp.send( 'Extensions.loadUnpacked', { path: extensionPath } ).catch( () => {} );
            page = await findExtensionTarget( cdp, source.extensionId, [ 'page', 'background_page' ], 8_000 );
        }

        if ( !page ) {
            // Yomitan normally opens an offscreen document; any extension page works
            const { targetId } = await cdp.send( 'Target.createTarget', {
                url: `chrome-extension://${source.extensionId}/info.html`
            });
            page = { targetId, type: 'page', url: '' };
            await sleep( 2000 );
        }

        const worker = await findExtensionTarget( cdp, source.extensionId, [ 'service_worker' ], 20_000 );
        if ( !worker )
            throw new Error( `Yomitan did not start in ${source.browserName}` );

        const { sessionId: workerSession } = await cdp.send( 'Target.attachToTarget', { targetId: worker.targetId, flatten: true } );
        const { sessionId: pageSession } = await cdp.send( 'Target.attachToTarget', { targetId: page.targetId, flatten: true } );

        progress( 'Reading Yomitan settings…' );

        const optionsResult = await evaluate(
            cdp,
            workerSession,
            `chrome.storage.local.get('options').then(r => JSON.stringify(r.options ?? null))`,
            true
        );
        // Yomitan stores its options as a JSON string
        let options = JSON.parse( optionsResult.value );
        if ( typeof options === 'string' )
            options = JSON.parse( options );
        if ( !options || typeof options !== 'object' || !Array.isArray( options.profiles ) )
            throw new Error( `Yomitan in ${source.browserName} has no saved settings` );

        progress( 'Exporting dictionaries (this takes about a minute per GB)…' );

        const blob = await evaluate(
            cdp,
            pageSession,
            `(async () => {
                const { Dexie } = await import('/lib/dexie.js');
                const db = new Dexie('dict');
                await db.open();
                try {
                    return await db.export({ numRowsPerChunk: 2000 });
                } finally {
                    db.close();
                }
            })()`,
            false,
            60 * 60_000
        );

        const { uuid } = await cdp.send( 'IO.resolveBlob', { objectId: blob.objectId }, pageSession );
        const handle = `blob:${uuid}`;

        const fd = fs.openSync( dictionaryFile, 'w' );
        let written = 0;
        try {
            for (;;) {
                const chunk = await cdp.send( 'IO.read', { handle, size: 8 * 1024 * 1024 }, pageSession );
                const data = Buffer.from( chunk.data, chunk.base64Encoded ? 'base64' : 'utf8' );
                fs.writeSync( fd, data );
                written += data.length;
                progress( `Saving dictionaries: ${( written / 1e6 ).toFixed( 0 )} MB` );
                if ( chunk.eof ) break;
            }
        } finally {
            fs.closeSync( fd );
            await cdp.send( 'IO.close', { handle }, pageSession ).catch( () => {} );
        }

        await cdp.send( 'Browser.close', {}, undefined, 10_000 ).catch( () => {} );

        return { options, dictionaryFile, dictionaryFileBytes: written };
    }
    catch ( error ) {
        if ( stderrTail )
            console.error( `[yomitan import] ${source.browserName} output:\n${stderrTail}` );
        throw error;
    }
    finally {
        if ( !await waitForExit( child, 10_000 ) ) {
            child.kill( 'SIGKILL' );
            await waitForExit( child, 5_000 );
        }
        fs.rmSync( profileRoot, { recursive: true, force: true } );
        if ( extensionPath !== source.extensionPath )
            fs.rmSync( extensionPath, { recursive: true, force: true } );
    }
}
