import { describe, expect, it } from 'vitest'
import { noticeFor } from '../src/main/notices'

const on = { sound: true, notifications: true }

describe('avisos', () => {
  it('no avisa de la tarea que estás mirando con la ventana enfocada', () => {
    expect(noticeFor({ id: 'a', status: 'ready' }, { ...on, focused: true, visibleTask: 'a' })).toMatchObject({ sound: false, notification: false })
  })
  it('avisa si la ventana no está enfocada o mirás otra tarea', () => {
    expect(noticeFor({ id: 'a', status: 'ready' }, { ...on, focused: false, visibleTask: 'a' })).toMatchObject({ sound: true, notification: true })
    expect(noticeFor({ id: 'a', status: 'needs_approval' }, { ...on, focused: true, visibleTask: 'b' })).toMatchObject({ sound: true, notification: true })
  })
  it('respeta Ajustes y usa el texto de "falló" para la preparación fallida', () => {
    expect(noticeFor({ id: 'a', status: 'prep_failed' }, { sound: false, notifications: true, focused: false, visibleTask: null })).toEqual({ sound: false, notification: true, key: 'failed' })
  })
})
