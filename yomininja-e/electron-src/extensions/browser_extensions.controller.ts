import { BrowserWindow, IpcMainInvokeEvent, dialog } from "electron";
import { BrowserExtensionsService } from "./browser_extensions.service";
import { InAppNotification } from "../common/types/in_app_notification";
import { BrowserExtensionJson } from "../@core/domain/browser_extension/browser_extension";
import { ipcMain } from "../common/ipc_main";
import { BrowserYomitanSourceJson } from "./yomitan_import/types";



export class BrowserExtensionsController {

    browserExtensionsService: BrowserExtensionsService;
    mainWindow: BrowserWindow;

    constructor( input: { browserExtensionsService: BrowserExtensionsService } ) {

        this.browserExtensionsService = input.browserExtensionsService;
    }

    async init( input: { mainWindow: BrowserWindow } ) {

        await this.browserExtensionsService.handleBuiltinExtensions();

        this.registersIpcHandlers();
        await this.browserExtensionsService.init();

        this.mainWindow = input.mainWindow;
    }

    private registersIpcHandlers() {

        ipcMain.handle( 'extensions:install_extension',
            async ( event: IpcMainInvokeEvent ): Promise< void > => {

                const filters: Electron.FileFilter[] = [{
                    name: 'Zipped Chrome Extension',
                    extensions: [ 'zip' ]
                }];

                const { filePaths } = await dialog.showOpenDialog(
                    this.mainWindow,
                    {
                        properties: ['openFile'],
                        filters,
                    }
                );

                const filePath = filePaths?.[0];

                if ( !filePath ) return;
                
                // console.log( filePath );

                await this.browserExtensionsService.installExtension({
                    zipFilePath: filePath
                })
                    .catch( error => {
                        console.error( error );

                        const notification: InAppNotification = {
                            type: 'error',
                            message: 'Extension installation has failed!'
                        };

                        ipcMain.send(
                            this.mainWindow,
                            'notifications:show',
                            notification
                        );
                    });
            }
        );
        
        ipcMain.handle( 'extensions:get_all_extensions', 
            async ( event: IpcMainInvokeEvent ): Promise< BrowserExtensionJson[] > => {
                return await this.browserExtensionsService.getInstalledExtensions();
            }
        );

        ipcMain.handle( 'extensions:open_extension_options', 
            async ( event: IpcMainInvokeEvent, extension: BrowserExtensionJson ): Promise< void > => {
                return await this.browserExtensionsService.openExtensionOptionsPage( extension.id );
            }
        );

        ipcMain.handle( 'extensions:handle_action_button_click', 
            async ( event: IpcMainInvokeEvent ): Promise< void > => {
                return await this.browserExtensionsService.handleActionButtonClick();
            }
        );

        ipcMain.handle( 'extensions:uninstall_extension', 
            async ( event: IpcMainInvokeEvent, extension: BrowserExtensionJson ): Promise< void > => {
                return await this.browserExtensionsService.uninstallExtension( extension );
            }
        );

        ipcMain.handle( 'extensions:clear_extension_data', 
            async ( event: IpcMainInvokeEvent, extension: BrowserExtensionJson ): Promise< void > => {
                return await this.browserExtensionsService.clearExtensionData( extension );
            }
        );

        ipcMain.handle( 'extensions:get_browser_yomitan_sources',
            async (): Promise< BrowserYomitanSourceJson[] > => {
                return this.browserExtensionsService.getBrowserYomitanSources()
                    .map( source => ({
                        id: source.id,
                        browserName: source.browserName,
                        profileName: source.profileName,
                        extensionVersion: source.extensionVersion,
                        dictionaryDataBytes: source.dictionaryDataBytes,
                    }));
            }
        );

        ipcMain.handle( 'extensions:import_yomitan_from_browser',
            async ( event: IpcMainInvokeEvent, sourceId: string ): Promise< { error?: string } > => {

                const sendProgress = ( message: string ) => {
                    console.log( `[yomitan import] ${message}` );
                    ipcMain.send( this.mainWindow, 'extensions:yomitan_import_progress', message );
                };

                try {
                    const result = await this.browserExtensionsService.importYomitanFromBrowser({
                        sourceId,
                        onProgress: sendProgress,
                    });

                    const notification: InAppNotification = {
                        type: 'success',
                        message: `Imported Yomitan ${result.extensionVersion} with its settings and dictionaries from ${result.browserName}`,
                    };
                    ipcMain.send( this.mainWindow, 'notifications:show', notification );

                    return {};
                }
                catch ( error ) {
                    console.error( '[yomitan import]', error );

                    const message = error instanceof Error ? error.message : String( error );
                    const notification: InAppNotification = {
                        type: 'error',
                        message: `Yomitan import failed: ${message}`,
                    };
                    ipcMain.send( this.mainWindow, 'notifications:show', notification );

                    return { error: message };
                }
            }
        );

        ipcMain.handle( 'extensions:toggle_extension', 
            async ( event: IpcMainInvokeEvent, extension: BrowserExtensionJson ): Promise< void > => {
                return await this.browserExtensionsService.toggleExtension( extension );
            }
        );
    }

    addBrowserWindow( window: BrowserWindow, selectWindow?: boolean ) {
        this.browserExtensionsService.addBrowserWindow( window, selectWindow );
    }

    async loadExtensions() {
        await this.browserExtensionsService.loadExtensions();
        this.browserExtensionsService.reloadWindows();
    }
}