import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { findBrowserYomitanSources, resolveManifestName } from './browser_yomitan_sources';
import { CdpPipeClient } from './cdp_pipe_client';
import { buildHeadlessBrowserArgs, snapshotYomitanStorage } from './browser_yomitan_exporter';
import { extensionFolderName, findInstalledYomitanDirs, installYomitanExtension } from './yomitan_importer';

function writeJson( filePath: string, data: any ) {
    fs.mkdirSync( path.dirname( filePath ), { recursive: true } );
    fs.writeFileSync( filePath, JSON.stringify( data ) );
}

describe( 'Yomitan browser import', () => {

    let root: string;
    let homeDir: string;
    let binDir: string;
    const yomitanId = 'likgccmbimhjbgkjambclfkhldnlhbnn';

    beforeEach( () => {
        root = fs.mkdtempSync( path.join( os.tmpdir(), 'yomitan-import-' ) );
        homeDir = path.join( root, 'home' );
        binDir = path.join( root, 'bin' );
        fs.mkdirSync( binDir, { recursive: true } );
        const vivaldi = path.join( binDir, 'vivaldi' );
        fs.writeFileSync( vivaldi, '#!/bin/sh\n' );
        fs.chmodSync( vivaldi, 0o755 );
    });

    afterEach( () => {
        fs.rmSync( root, { recursive: true, force: true } );
    });

    function createVivaldiProfile( profileDirName: string, extensionVersion: string ) {
        const userData = path.join( homeDir, '.config/vivaldi' );
        const profile = path.join( userData, profileDirName );
        writeJson( path.join( profile, 'Extensions', yomitanId, `${extensionVersion}_0`, 'manifest.json' ), {
            name: 'Yomitan Popup Dictionary',
            version: extensionVersion,
            key: 'abc',
            author: { email: 'themoeway@googlegroups.com' },
        });
        writeJson( path.join( profile, 'Extensions', 'otherextension', '1.0_0', 'manifest.json' ), { name: 'Other', version: '1.0' } );
        const leveldb = path.join( profile, 'IndexedDB', `chrome-extension_${yomitanId}_0.indexeddb.leveldb` );
        fs.mkdirSync( leveldb, { recursive: true } );
        fs.writeFileSync( path.join( leveldb, '000001.ldb' ), Buffer.alloc( 1000 ) );
        fs.writeFileSync( path.join( leveldb, 'LOCK' ), '' );
        const settings = path.join( profile, 'Local Extension Settings', yomitanId );
        fs.mkdirSync( settings, { recursive: true } );
        fs.writeFileSync( path.join( settings, '000003.log' ), 'options' );
        writeJson( path.join( userData, 'Local State' ), { profile: { info_cache: { Default: { name: 'Work' } } } } );
        return profile;
    }

    it( 'finds Yomitan in browser profiles, with the newest version and its data size', () => {
        createVivaldiProfile( 'Default', '26.1.1.0' );
        fs.mkdirSync( path.join( homeDir, '.config/vivaldi/Default/Extensions', yomitanId, '25.0.0.0_0' ) );

        const sources = findBrowserYomitanSources({ platform: 'linux', homeDir, envPath: binDir });

        expect( sources ).toHaveLength( 1 );
        expect( sources[0] ).toMatchObject({
            browserName: 'Vivaldi',
            browserExecutable: path.join( binDir, 'vivaldi' ),
            profileDirName: 'Default',
            profileName: 'Work',
            extensionId: yomitanId,
            extensionVersion: '26.1.1.0',
            isUnpacked: false,
            dictionaryDataBytes: 1000,
        });
    });

    it( 'skips browsers whose executable is missing', () => {
        createVivaldiProfile( 'Default', '26.1.1.0' );
        const browsers = [{ name: 'Vivaldi', userDataDirs: [ 'vivaldi' ], executables: [ 'vivaldi' ] }];
        expect( findBrowserYomitanSources({ platform: 'linux', homeDir, envPath: path.join( root, 'empty' ), browsers }) ).toHaveLength( 0 );
    });

    it( 'finds Yomitan in browsers that keep the profile in the data directory (Opera)', () => {
        const userData = path.join( homeDir, '.config/opera' );
        writeJson( path.join( userData, 'Extensions', yomitanId, '26.1.1.0_0', 'manifest.json' ), {
            name: 'Yomitan Popup Dictionary', version: '26.1.1.0',
        });
        const opera = path.join( binDir, 'opera' );
        fs.writeFileSync( opera, '#!/bin/sh\n' );
        fs.chmodSync( opera, 0o755 );
        const browsers = [{ name: 'Opera', userDataDirs: [ 'opera' ], executables: [ 'opera' ] }];

        const sources = findBrowserYomitanSources({ platform: 'linux', homeDir, envPath: binDir, browsers });

        expect( sources ).toHaveLength( 1 );
        expect( sources[0] ).toMatchObject({ browserName: 'Opera', profileDirName: '', profileName: 'Default' });
    });

    it( 'names a new extension folder like zip installs', () => {
        expect( extensionFolderName( { author: { email: 'themoeway@googlegroups.com' } }, 'Yomitan Popup Dictionary' ) )
            .toBe( 'themoeway@googlegroups.com.Yomitan Popup Dictionary' );
    });

    it( 'resolves localized extension names', () => {
        const extensionPath = path.join( root, 'ext' );
        writeJson( path.join( extensionPath, '_locales/en/messages.json' ), { extensionName: { message: 'Yomitan Popup Dictionary' } } );
        expect( resolveManifestName( extensionPath, { name: '__MSG_extensionName__', default_locale: 'en' } ) )
            .toBe( 'Yomitan Popup Dictionary' );
    });

    it( 'copies only Yomitan storage, without lock files', () => {
        createVivaldiProfile( 'Default', '26.1.1.0' );
        const [ source ] = findBrowserYomitanSources({ platform: 'linux', homeDir, envPath: binDir });
        const target = path.join( root, 'snapshot' );

        snapshotYomitanStorage( source, target );

        const leveldb = path.join( target, 'Default/IndexedDB', `chrome-extension_${yomitanId}_0.indexeddb.leveldb` );
        expect( fs.readdirSync( leveldb ) ).toEqual([ '000001.ldb' ]);
        expect( fs.existsSync( path.join( target, 'Default/Local Extension Settings', yomitanId, '000003.log' ) ) ).toBe( true );
        expect( fs.existsSync( path.join( target, 'Default/Extensions' ) ) ).toBe( false );
    });

    it( 'starts the browser headless with a debugging pipe and the extension', () => {
        const args = buildHeadlessBrowserArgs({ profileRoot: '/tmp/p', extensionPath: '/tmp/e' });
        expect( args ).toEqual( expect.arrayContaining([
            '--headless=new', '--user-data-dir=/tmp/p', '--remote-debugging-pipe', '--load-extension=/tmp/e',
        ]) );
    });

    it( 'replaces YomiNinja\'s Yomitan and keeps the previous one as a backup', () => {
        const extensionsDir = path.join( root, 'extensions' );
        const oldDir = path.join( extensionsDir, 'themoeway@googlegroups.com.Yomitan Popup Dictionary' );
        writeJson( path.join( oldDir, 'manifest.json' ), { name: 'Yomitan Popup Dictionary', version: '25.0' } );
        writeJson( path.join( extensionsDir, 'Other/manifest.json' ), { name: 'Other' } );

        const profile = createVivaldiProfile( 'Default', '26.1.1.0' );
        const sourceExtension = path.join( profile, 'Extensions', yomitanId, '26.1.1.0_0' );
        writeJson( path.join( sourceExtension, '_metadata/verified_contents.json' ), {} );

        const backupDir = path.join( root, 'backups' );
        const result = installYomitanExtension({
            sourceExtensionPath: sourceExtension,
            extensionsDir,
            backupDir,
        });

        expect( result.extensionPath ).toBe( oldDir );
        const manifest = JSON.parse( fs.readFileSync( path.join( oldDir, 'manifest.json' ), 'utf8' ) );
        expect( manifest.version ).toBe( '26.1.1.0' );
        expect( manifest.key ).toBeUndefined();
        expect( fs.existsSync( path.join( oldDir, '_metadata' ) ) ).toBe( false );
        expect( findInstalledYomitanDirs( extensionsDir ) ).toEqual([ oldDir ]);
        const backupManifest = JSON.parse( fs.readFileSync( path.join( result.backups[0], 'manifest.json' ), 'utf8' ) );
        expect( backupManifest.version ).toBe( '25.0' );
    });

    it( 'talks CDP over NUL-separated pipe messages', async () => {
        const toBrowser = new PassThrough();
        const fromBrowser = new PassThrough();
        const client = new CdpPipeClient( toBrowser, fromBrowser );

        const sent: any[] = [];
        toBrowser.on( 'data', ( chunk: Buffer ) => {
            for ( const raw of chunk.toString().split( '\0' ).filter( Boolean ) ) {
                const message = JSON.parse( raw );
                sent.push( message );
                const reply = message.method === 'Fail' ?
                    { id: message.id, error: { message: 'nope' } } :
                    { id: message.id, result: { ok: message.params.value } };
                // An event and a reply split across chunks
                const text = JSON.stringify({ method: 'Some.event' }) + '\0' + JSON.stringify( reply ) + '\0';
                fromBrowser.write( text.slice( 0, 10 ) );
                fromBrowser.write( text.slice( 10 ) );
            }
        });

        await expect( client.send( 'Echo', { value: 42 }, 'session-1' ) ).resolves.toEqual({ ok: 42 });
        await expect( client.send( 'Fail' ) ).rejects.toThrow( 'Fail: nope' );
        expect( sent[0] ).toMatchObject({ method: 'Echo', sessionId: 'session-1' });
    });
});
