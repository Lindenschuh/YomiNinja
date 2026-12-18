import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, List, ListItem, ListItemText, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { ipcRenderer } from "../../utils/ipc-renderer";
import type { BrowserYomitanSourceJson } from "../../../electron-src/extensions/yomitan_import/types";

type Props = {
    open: boolean;
    onClose: () => void;
};

function formatSize( bytes: number ): string {
    if ( bytes >= 1e9 ) return `${( bytes / 1e9 ).toFixed( 1 )} GB`;
    return `${Math.max( 1, Math.round( bytes / 1e6 ) )} MB`;
}

export default function YomitanBrowserImport( props: Props ) {

    const { open, onClose } = props;

    const [ sources, setSources ] = useState< BrowserYomitanSourceJson[] | undefined >();
    const [ running, setRunning ] = useState( false );
    const [ progress, setProgress ] = useState( '' );
    const [ error, setError ] = useState( '' );
    const [ finished, setFinished ] = useState( false );

    useEffect( () => {
        if ( !open ) return;

        setSources( undefined );
        setError( '' );
        setProgress( '' );
        setFinished( false );

        ipcRenderer.invoke( 'extensions:get_browser_yomitan_sources' )
            .then( ( result: BrowserYomitanSourceJson[] ) => setSources( result || [] ) )
            .catch( () => setSources( [] ) );
    }, [ open ] );

    useEffect( () => {
        ipcRenderer.on( 'extensions:yomitan_import_progress', ( event, message: string ) => {
            setProgress( message );
        });
        return () => {
            ipcRenderer.removeAllListeners( 'extensions:yomitan_import_progress' );
        };
    }, [] );

    async function startImport( source: BrowserYomitanSourceJson ) {
        setRunning( true );
        setError( '' );
        setProgress( 'Starting…' );

        const result: { error?: string } = await ipcRenderer.invoke( 'extensions:import_yomitan_from_browser', source.id );

        setRunning( false );

        if ( result?.error ) {
            setError( result.error );
            return;
        }

        setFinished( true );
    }

    const sourceList = sources?.map( source => (
        <ListItem key={ source.id }
            secondaryAction={
                <Button variant="contained"
                    disabled={ running }
                    onClick={ () => startImport( source ) }
                >
                    Import
                </Button>
            }
        >
            <ListItemText
                primary={ `${source.browserName} — ${source.profileName}` }
                secondary={ `Yomitan ${source.extensionVersion} · ${formatSize( source.dictionaryDataBytes )} of dictionary data` }
            />
        </ListItem>
    ));

    return (
        <Dialog open={ open }
            onClose={ running ? undefined : onClose }
            maxWidth='sm'
            fullWidth
        >
            <DialogTitle> Import Yomitan from a browser </DialogTitle>

            <DialogContent>

                { !finished &&
                    <Typography mb={2}>
                        Copies Yomitan, its settings and all dictionaries from a Chromium-based browser
                        (Vivaldi, Chrome, Chromium, Brave, Edge or Opera). This replaces the Yomitan
                        settings and dictionaries in YomiNinja. The browser can stay open: its data is
                        only read.
                    </Typography>
                }

                { sources === undefined &&
                    <Box display='flex' justifyContent='center' m={2}>
                        <CircularProgress/>
                    </Box>
                }

                { sources?.length === 0 &&
                    <Alert severity="info">
                        No Yomitan installation was found in a supported browser.
                    </Alert>
                }

                { !finished && sources && sources.length > 0 &&
                    <List dense> { sourceList } </List>
                }

                { running &&
                    <Box mt={2}>
                        <Typography mb={1}> { progress } </Typography>
                        <LinearProgress/>
                        <Typography variant="body2" mt={1} color="text.secondary">
                            Large dictionary collections take a few minutes.
                        </Typography>
                    </Box>
                }

                { error &&
                    <Alert severity="error" sx={{ mt: 2 }}> { error } </Alert>
                }

                { finished &&
                    <Alert severity="success">
                        Yomitan was imported with its settings and dictionaries.
                    </Alert>
                }

            </DialogContent>

            <DialogActions>
                <Button onClick={ onClose } disabled={ running }>
                    { finished ? 'Done' : 'Close' }
                </Button>
            </DialogActions>
        </Dialog>
    );
}
