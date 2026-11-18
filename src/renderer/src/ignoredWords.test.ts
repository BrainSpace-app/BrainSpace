import { describe, expect, it } from 'vitest'
import { addWords, parseWords, readWords, removeWord, renameWord, searchWords } from './ignoredWords'

describe('ignored words', () => {
  it('reads several words at once, in lower case', () => {
    expect(parseWords(' CER, ski;  Vorlesung\nTUM ')).toEqual(['cer', 'ski', 'vorlesung', 'tum'])
  })

  it('adds words each once, in alphabetical order', () => {
    expect(addWords(['ski', 'cer'], 'Übung, cer abc')).toEqual(['abc', 'cer', 'ski', 'übung'])
  })

  it('changes a word, merges it with one that is there, and removes it when emptied', () => {
    expect(renameWord(['cer', 'ski'], 'ski', 'Skiing')).toEqual(['cer', 'skiing'])
    expect(renameWord(['cer', 'ski'], 'ski', 'cer')).toEqual(['cer'])
    expect(renameWord(['cer', 'ski'], 'ski', '  ')).toEqual(['cer'])
  })

  it('removes a word', () => {
    expect(removeWord(['cer', 'ski'], 'cer')).toEqual(['ski'])
  })

  it('finds the words that contain the search, ignoring case', () => {
    expect(searchWords(['cer', 'vorlesung', 'übung'], 'UNG')).toEqual(['vorlesung', 'übung'])
    expect(searchWords(['cer', 'ski'], ' ')).toEqual(['cer', 'ski'])
  })

  it('reads a stored list, whatever was stored', () => {
    expect(readWords(['Ski', 3, 'cer', 'ski'])).toEqual(['cer', 'ski'])
    expect(readWords('cer')).toEqual([])
    expect(readWords(undefined)).toEqual([])
  })
})
