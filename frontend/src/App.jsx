import React, { Suspense, lazy } from 'react'
import Navbar from './components/Navbar'
import { Routes, Route } from 'react-router-dom'
import Footer from './components/Footer'
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { AIProvider } from './context/AIContext'
import ErrorBoundary from './components/ErrorBoundary'

const Home = lazy(() => import('./pages/Home'))
const Doctors = lazy(() => import('./pages/Doctor'))
const Login = lazy(() => import('./pages/Login'))
const About = lazy(() => import('./pages/About'))
const Contact = lazy(() => import('./pages/Contact'))
const Appointment = lazy(() => import('./pages/Appointment'))
const MyAppointments = lazy(() => import('./pages/MyAppointments'))
const MyProfile = lazy(() => import('./pages/MyProfile'))
const PrivacyConsents = lazy(() => import('./pages/PrivacyConsents'))
const HealthDashboard = lazy(() => import('./pages/HealthDashboard'))
const Verify = lazy(() => import('./pages/Verify'))
const AIAssistant = lazy(() => import('./components/AIAssistant'))

const PageFallback = () => (
  <div role="status" aria-live="polite" className='py-16 text-center text-sm text-gray-500'>
    Loading view...
  </div>
)

const App = () => {
  return (
    <AIProvider>
      <div className='mx-4 sm:mx-[10%]'>
        <ToastContainer />
        <Navbar />
        <ErrorBoundary>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path='/' element={<Home />} />
              <Route path='/doctors' element={<Doctors />} />
              <Route path='/doctors/:speciality' element={<Doctors />} />
              <Route path='/login' element={<Login />} />
              <Route path='/about' element={<About />} />
              <Route path='/contact' element={<Contact />} />
              <Route path='/appointment/:docId' element={<Appointment />} />
              <Route path='/my-appointments' element={<MyAppointments />} />
              <Route path='/my-profile' element={<MyProfile />} />
              <Route path='/health-dashboard' element={<HealthDashboard />} />
              <Route path='/privacy-consents' element={<PrivacyConsents />} />
              <Route path='/verify' element={<Verify />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        <Footer />
        <Suspense fallback={null}>
          <AIAssistant />
        </Suspense>
      </div>
    </AIProvider>
  )
}

export default App