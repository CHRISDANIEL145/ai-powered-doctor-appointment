import React, { Suspense, lazy, useContext } from 'react';
import { DoctorContext } from './context/DoctorContext';
import { AdminContext } from './context/AdminContext';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import ErrorBoundary from './components/ErrorBoundary';

const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/admin/Dashboard'));
const AllAppointments = lazy(() => import('./pages/admin/AllAppointments'));
const AddDoctor = lazy(() => import('./pages/admin/AddDoctor'));
const DoctorsList = lazy(() => import('./pages/admin/DoctorsList'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'));
const Patients = lazy(() => import('./pages/admin/Patients'));
const KnowledgeBase = lazy(() => import('./pages/admin/KnowledgeBase'));
const DoctorAppointments = lazy(() => import('./pages/doctor/DoctorAppointments'));
const DoctorDashboard = lazy(() => import('./pages/doctor/DoctorDashboard'));
const DoctorProfile = lazy(() => import('./pages/doctor/DoctorProfile'));

const PortalFallback = () => (
  <div role="status" aria-live="polite" className='p-8 text-sm text-gray-500'>
    Loading portal section...
  </div>
);

const App = () => {

  const { dToken } = useContext(DoctorContext);
  const { aToken } = useContext(AdminContext);

  return dToken || aToken ? (
    <div className='bg-[#F8F9FD]'>
      <ToastContainer />
      <Navbar />
      <div className='flex items-start'>
        <Sidebar />
        <ErrorBoundary>
          <Suspense fallback={<PortalFallback />}>
            <Routes>
              <Route
                path='/'
                element={<Navigate to={aToken ? '/admin-dashboard' : '/doctor-dashboard'} replace />}
              />
              <Route path='/admin-dashboard' element={<Dashboard />} />
              <Route path='/all-appointments' element={<AllAppointments />} />
              <Route path='/add-doctor' element={<AddDoctor />} />
              <Route path='/doctor-list' element={<DoctorsList />} />
              <Route path='/patients' element={<Patients />} />
              <Route path='/knowledge-base' element={<KnowledgeBase />} />
              <Route path='/audit-logs' element={<AuditLogs />} />
              <Route path='/doctor-dashboard' element={<DoctorDashboard />} />
              <Route path='/doctor-appointments' element={<DoctorAppointments />} />
              <Route path='/doctor-profile' element={<DoctorProfile />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  ) : (
    <>
      <ToastContainer />
      <ErrorBoundary>
        <Suspense fallback={<PortalFallback />}>
          <Login />
        </Suspense>
      </ErrorBoundary>
    </>
  );
};

export default App;
