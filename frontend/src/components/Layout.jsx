import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { homePathFor, useAuth } from '../auth.jsx';
import logo from '../assets/logo.png';
import Icon from './icons.jsx';

const NAV = {
  user: [
    ['/tickets', 'My Tickets', 'tickets'],
    ['/tickets/new', 'New Ticket', 'plus'],
    ['/halls', 'Book a Hall', 'hall'],
    ['/bookings', 'My Bookings', 'calendar'],
  ],
  support: [
    ['/assigned', 'Assigned to Me', 'inbox'],
    ['/tickets', 'My Tickets', 'tickets'],
    ['/tickets/new', 'New Ticket', 'plus'],
    ['/halls', 'Book a Hall', 'hall'],
    ['/bookings', 'My Bookings', 'calendar'],
  ],
  admin: [
    ['/admin', 'Dashboard', 'dashboard'],
    ['/admin/tickets', 'All Tickets', 'tickets'],
    ['/admin/users', 'Users', 'users'],
    ['/admin/halls', 'Manage Halls', 'hall'],
    ['/admin/bookings', 'Booking Requests', 'check'],
    ['/tickets/new', 'New Ticket', 'plus'],
    ['/tickets', 'My Tickets', 'tickets'],
    ['/halls', 'Book a Hall', 'calendar'],
  ],
};

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const signOut = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <div className="mobilebar">
        <button className="menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">
          <Icon name="menu" size={22} />
        </button>
        <img src={logo} alt="Aakar Foundry" />
        <b>IT Helpdesk</b>
      </div>
      {open && <div className="sidebar-scrim" onClick={() => setOpen(false)} />}

      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <Link to={homePathFor(user.role)} className="brand" onClick={() => setOpen(false)}>
          <img src={logo} alt="Aakar Foundry" />
          <div>
            <b>Aakar Foundry</b>
            <span>IT Helpdesk</span>
          </div>
        </Link>
        <nav className="side-nav" onClick={() => setOpen(false)}>
          {NAV[user.role].map(([to, label, icon]) => (
            <NavLink key={to + label} to={to} end className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon name={icon} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="side-user">
          <Link to="/profile" className="who" onClick={() => setOpen(false)}>
            <span className="avatar">{(user.name || '?').trim().charAt(0).toUpperCase()}</span>
            <span>
              <b>{user.name}</b>
              <small>{user.role}</small>
            </span>
          </Link>
          <button className="signout" onClick={signOut}>
            <Icon name="logout" /> Sign out
          </button>
        </div>
      </aside>

      <div className="main-col">
        <main className="container">
          <Outlet />
        </main>
        <div className="footer">© Aakar Foundry Pvt Ltd · IT Support &amp; Facility Management</div>
      </div>
    </div>
  );
}
