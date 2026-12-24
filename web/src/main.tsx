import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import { client, ToastProvider } from './lib/api'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}><BrowserRouter basename={import.meta.env.BASE_URL}><ToastProvider><App /></ToastProvider></BrowserRouter></QueryClientProvider>,
)
