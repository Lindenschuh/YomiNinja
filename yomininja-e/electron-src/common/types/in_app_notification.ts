
export type InAppNotification = {
    type: 'info' | 'error' | 'success';
    message: string;
    autoHideDuration?: number;
};