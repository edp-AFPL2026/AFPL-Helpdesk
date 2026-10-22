import { Navigate, Route, Routes } from 'react-router-dom';
import { homePathFor, useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import Profile from './pages/Profile.jsx';
import { AssignedTickets, MyTickets } from './pages/TicketLists.jsx';
import NewTicket from './pages/NewTicket.jsx';
import TicketDetail from './pages/TicketDetail.jsx';
import Halls from './pages/Halls.jsx';
import MyBookings from './pages/MyBookings.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';
import AdminTickets from './pages/AdminTickets.jsx';
import AdminUsers from './pages/AdminUsers.jsx';
import AdminHalls from './pages/AdminHalls.jsx';
import AdminBookings from './pages/AdminBookings.jsx';

/** Requires login, and optionally one of the given roles. */
function Guard({ roles, children }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to={homePathFor(user.role)} replace />;
  return children;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return <Navigate to={user ? homePathFor(user.role) : '/login'} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/" element={<Home />} />

      <Route
        element={
          <Guard>
            <Layout />
          </Guard>
        }
      >
        <Route path="/profile" element={<Profile />} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/tickets/new" element={<NewTicket />} />
        <Route path="/tickets/:id" element={<TicketDetail />} />
        <Route path="/halls" element={<Halls />} />
        <Route path="/bookings" element={<MyBookings />} />

        <Route
          path="/assigned"
          element={
            <Guard roles={['support', 'admin']}>
              <AssignedTickets />
            </Guard>
          }
        />

        <Route path="/admin" element={<Guard roles={['admin']}><AdminDashboard /></Guard>} />
        <Route path="/admin/tickets" element={<Guard roles={['admin']}><AdminTickets /></Guard>} />
        <Route path="/admin/users" element={<Guard roles={['admin']}><AdminUsers /></Guard>} />
        <Route path="/admin/halls" element={<Guard roles={['admin']}><AdminHalls /></Guard>} />
        <Route path="/admin/bookings" element={<Guard roles={['admin']}><AdminBookings /></Guard>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
