import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { applyDocumentLang } from './i18n/locale'
import './styles/tokens.css'
import './styles/components.css'

applyDocumentLang()
createApp(App).use(router).mount('#app')
