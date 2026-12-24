export const isLimit = (value: number): boolean => Number.isInteger(value) && value >= 0

export const isStep = (minutes: number): boolean => Number.isFinite(minutes) && minutes > 0
