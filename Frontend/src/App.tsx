import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { SocketProvider } from './context/SocketContext'
import { AuthProvider } from './context/AuthProvider'
import { useAuth } from './hooks/useAuth'
import type { UserRole } from './context/authContext'
import { AppLayout } from './components/AppLayout'
import { AdminDispatchPage } from './pages/AdminDispatchPage'
import { AdminPortalPage } from './pages/AdminPortalPage'
import { BloodBankPage } from './pages/BloodBankPage'
import { ChooseDoctorPage } from './pages/ChooseDoctorPage'
import { DashboardPage } from './pages/DashboardPage'
import { DoctorPatientsPage } from './pages/DoctorPatientsPage'
import { DriverOnboardingPage } from './pages/DriverOnboardingPage'
import { DriverTasksPage } from './pages/DriverTasksPage'
import { DriverTripDetailPage } from './pages/DriverTripDetailPage'
import { EmergencyBookingPage } from './pages/EmergencyBookingPage'
import { EmergencyTrackingPage } from './pages/EmergencyTrackingPage'
import { HospitalIpdDeskPage } from './pages/HospitalIpdDeskPage'
import { LandingPage } from './pages/LandingPage'
import { LoginPage } from './pages/LoginPage'
import { SignupPage } from './pages/SignupPage'
import './App.css'

function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: React.ReactNode
  allowedRoles?: UserRole[]
}) {
  const { isLoading, user } = useAuth()

  if (isLoading) {
    return <div className="loading-screen">Preparing your care space...</div>
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />
  }

  return <AppLayout>{children}</AppLayout>
}

function AppRoutes() {
  const { user } = useAuth()

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
      <Route path="/signup" element={user ? <Navigate to="/dashboard" replace /> : <SignupPage />} />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/patients/new"
        element={<Navigate to="/dashboard" replace />}
      />
      <Route
        path="/blood-banks"
        element={
          <ProtectedRoute>
            <BloodBankPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/choose-doctor"
        element={
          <ProtectedRoute>
            <ChooseDoctorPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/emergency"
        element={
          <ProtectedRoute>
            <EmergencyBookingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/emergency/track/:bookingId"
        element={
          <ProtectedRoute>
            <EmergencyTrackingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ipd-desk"
        element={
          <ProtectedRoute allowedRoles={['hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor']}>
            <HospitalIpdDeskPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['admin', 'hospital', 'hospital_admin']}>
            <AdminPortalPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manage-users"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminPortalPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/patients"
        element={
          <ProtectedRoute allowedRoles={['doctor', 'admin']}>
            <DoctorPatientsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/doctor-dashboard"
        element={
          <ProtectedRoute allowedRoles={['doctor', 'admin', 'hospital']}>
            <DoctorPatientsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ambulance-tasks"
        element={
          <ProtectedRoute allowedRoles={['driver', 'ambulance_driver', 'admin']}>
            <DriverTasksPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/driver/register"
        element={
          <ProtectedRoute allowedRoles={['driver', 'ambulance_driver', 'admin']}>
            <DriverOnboardingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/driver/trips/:bookingId"
        element={
          <ProtectedRoute allowedRoles={['driver', 'ambulance_driver', 'admin']}>
            <DriverTripDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/dispatch"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminDispatchPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function App() {
  return (
    <BrowserRouter>
      <SocketProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </SocketProvider>
    </BrowserRouter>
  )
}

export default App
