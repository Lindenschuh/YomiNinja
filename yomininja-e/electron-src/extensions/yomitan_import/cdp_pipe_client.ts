import { ChildProcess } from 'child_process';
import { Readable, Writable } from 'stream';

// Minimal Chrome DevTools Protocol client for a browser started with
// --remote-debugging-pipe: messages are JSON, separated by NUL bytes.
// The browser reads commands from fd 3 and writes responses to fd 4.

type PendingCommand = {
    resolve: ( result: any ) => void;
    reject: ( error: Error ) => void;
    method: string;
};

export class CdpPipeClient {

    private nextId = 0;
    private pending = new Map< number, PendingCommand >();
    private buffer = Buffer.alloc( 0 );
    private closedError: Error | undefined;

    constructor(
        private readonly input: Writable,
        output: Readable
    ) {
        output.on( 'data', ( chunk: Buffer ) => this.onData( chunk ) );
        output.on( 'close', () => this.failAll( new Error( 'Browser closed the debugging pipe' ) ) );
        output.on( 'error', error => this.failAll( error ) );
        input.on( 'error', error => this.failAll( error ) );
    }

    static fromProcess( child: ChildProcess ): CdpPipeClient {
        const input = child.stdio[3] as Writable;
        const output = child.stdio[4] as Readable;
        if ( !input || !output )
            throw new Error( 'The browser was not started with debugging pipes' );
        return new CdpPipeClient( input, output );
    }

    send< T = any >( method: string, params: object = {}, sessionId?: string, timeoutMs = 60_000 ): Promise< T > {

        if ( this.closedError )
            return Promise.reject( this.closedError );

        const id = ++this.nextId;
        const message = JSON.stringify({ id, method, params, sessionId });

        return new Promise< T >( ( resolve, reject ) => {

            const timer = setTimeout( () => {
                this.pending.delete( id );
                reject( new Error( `${method} timed out` ) );
            }, timeoutMs );

            this.pending.set( id, {
                method,
                resolve: result => { clearTimeout( timer ); resolve( result ); },
                reject: error => { clearTimeout( timer ); reject( error ); },
            });

            this.input.write( message + '\0' );
        });
    }

    private onData( chunk: Buffer ) {

        this.buffer = Buffer.concat([ this.buffer, chunk ]);

        let end: number;
        while ( ( end = this.buffer.indexOf( 0 ) ) !== -1 ) {

            const raw = this.buffer.subarray( 0, end ).toString( 'utf8' );
            this.buffer = this.buffer.subarray( end + 1 );

            let message: any;
            try {
                message = JSON.parse( raw );
            } catch {
                continue;
            }

            if ( typeof message?.id !== 'number' ) continue; // Events are not needed

            const pending = this.pending.get( message.id );
            if ( !pending ) continue;
            this.pending.delete( message.id );

            if ( message.error )
                pending.reject( new Error( `${pending.method}: ${message.error.message}` ) );
            else
                pending.resolve( message.result );
        }
    }

    private failAll( error: Error ) {
        this.closedError = error;
        for ( const pending of this.pending.values() )
            pending.reject( error );
        this.pending.clear();
    }
}
