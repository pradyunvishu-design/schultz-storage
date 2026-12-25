import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import './index.css'
import App from './App'

// The admin dashboard is split out so public visitors never download it.
const AdminApp = lazy(() => import('./admin/AdminApp'))

function AdminLoading() {
  return (
    <div className="grid min-h-dvh place-items-center bg-paper px-6 text-center text-ink">
      <p role="status" className="font-display text-lg font-semibold">
        Loading the owner dashboard…
      </p>
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route
          path="/admin/*"
          element={
            <Suspense fallback={<AdminLoading />}>
              <AdminApp />
            </Suspense>
          }
        />
        <Route path="/*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
