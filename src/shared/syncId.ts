/** Whether a deck uid, document id or device id can be one segment of a sync path. */
export const isSyncId = (value: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(value)
