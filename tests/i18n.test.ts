import { describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json'
import { detectLocale, I18n, resolveLocale } from '../src/engine/i18n'

describe('i18n', () => {
  it('resolves cleanly to English for Oculus Bloc', () => {
    expect(detectLocale(['en-US'])).toBe('en')
    expect(detectLocale([])).toBe('en')
    expect(resolveLocale('en', ['fr-FR'])).toBe('en')
    expect(resolveLocale('', undefined)).toBe('en')
  })

  it('interpolates placeholders cleanly', () => {
    const i18n = new I18n('en')
    expect(i18n.t('game.title')).toBe('OCULUS BLOC')
    expect(i18n.t('hud.distance', { m: 42 })).toBe('42 M')
    expect(i18n.t('results.rank', { rank: 1 })).toBe('ARCHIVE #1')
    expect(Object.keys(en).length).toBeGreaterThan(20)
  })
})
