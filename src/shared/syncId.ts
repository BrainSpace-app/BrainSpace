/** Whether a deck uid, document id or device id can be one segment of a sync path. */
export const isSyncId = (value: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(value)

/** Whether a deck uid can be a sync id: the document id `d-<uid>` has to be one too. */
export const isDeckUid = (value: string): boolean => isSyncId(`d-${value}`)

export const isPathSegment = (value: string): boolean => value !== '' && value !== '.' && value !== '..' && !/[\\\0]/.test(value)

export const isSendableDoc = (docId: string): boolean => docId.split('/').every(isPathSegment)
