import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import es from '../../shared/locales/es.json'
import en from '../../shared/locales/en.json'

export function systemLang(): 'es' | 'en' {
  return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en'
}

void i18n.use(initReactI18next).init({
  resources: { es: { translation: es }, en: { translation: en } },
  lng: systemLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false
})

export default i18n
