import { Component, lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { homePathFor, useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import NavTracker from './NavTracker.jsx';

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{ padding: 32, fontFamily: 'sans-serif' }}>
        <h2 style={{ color: '#c0392b' }}>Page error</h2>
        <pre style={{ background: '#fef2f2', padding: 16, borderRadius: 8, overflowX: 'auto', fontSize: 13 }}>
          {error?.stack || String(error)}
        </pre>
        <button onClick={() => this.setState({ error: null })} style={{ marginTop: 12 }}>
          Try again
        </button>
      </div>
    );
  }
}
const Profile = lazy(() => import('./pages/Profile.jsx'));
const AssignedTickets = lazy(() => import('./pages/TicketLists.jsx').then((m) => ({ default: m.AssignedTickets })));
const MyTickets = lazy(() => import('./pages/TicketLists.jsx').then((m) => ({ default: m.MyTickets })));
const DepartmentTickets = lazy(() => import('./pages/TicketLists.jsx').then((m) => ({ default: m.DepartmentTickets })));
const DepartmentComplaints = lazy(() => import('./pages/TicketLists.jsx').then((m) => ({ default: m.DepartmentComplaints })));
const NewTicket = lazy(() => import('./pages/NewTicket.jsx'));
const TicketDetail = lazy(() => import('./pages/TicketDetail.jsx'));
const Halls = lazy(() => import('./pages/Halls.jsx'));
const MyDashboard = lazy(() => import('./pages/MyDashboard.jsx'));
const MyBookings = lazy(() => import('./pages/MyBookings.jsx'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard.jsx'));
const AdminTickets = lazy(() => import('./pages/AdminTickets.jsx'));
const AdminUsers = lazy(() => import('./pages/AdminUsers.jsx'));
const AdminUserDetail = lazy(() => import('./pages/AdminUserDetail.jsx'));
const AdminHalls = lazy(() => import('./pages/AdminHalls.jsx'));
const AdminSettings = lazy(() => import('./pages/AdminSettings.jsx'));
const AdminLogs = lazy(() => import('./pages/AdminLogs.jsx'));
const AdminInbox = lazy(() => import('./pages/AdminInbox.jsx'));
const AdminMailboxes = lazy(() => import('./pages/AdminMailboxes.jsx'));
const AdminDepartments = lazy(() => import('./pages/AdminDepartments.jsx'));
const AdminCategories = lazy(() => import('./pages/AdminCategories.jsx'));
const AdminBookings = lazy(() => import('./pages/AdminBookings.jsx'));
const AdminVendors = lazy(() => import('./pages/AdminVendors.jsx'));
const VendorForm = lazy(() => import('./pages/VendorForm.jsx'));
const VendorDetail = lazy(() => import('./pages/VendorDetail.jsx'));
const AdminAssets = lazy(() => import('./pages/AdminAssets.jsx'));
const UsersAssetsOverview = lazy(() => import('./pages/UsersAssetsOverview.jsx'));
const AssetForm = lazy(() => import('./pages/AssetForm.jsx'));
const AssetDetail = lazy(() => import('./pages/AssetDetail.jsx'));
const AssetHistory = lazy(() => import('./pages/AssetHistory.jsx'));
const AdminAMC = lazy(() => import('./pages/AdminAMC.jsx'));
const AMCForm = lazy(() => import('./pages/AMCForm.jsx'));
const AMCDetail = lazy(() => import('./pages/AMCDetail.jsx'));
const AmcHistory = lazy(() => import('./pages/AmcHistory.jsx'));
const AdminLicenses = lazy(() => import('./pages/AdminLicenses.jsx'));
const LicenseForm = lazy(() => import('./pages/LicenseForm.jsx'));
const LicenseDetail = lazy(() => import('./pages/LicenseDetail.jsx'));
const LicenseHistory = lazy(() => import('./pages/LicenseHistory.jsx'));
const LicenseDashboard = lazy(() => import('./pages/LicenseDashboard.jsx'));
const DepartmentAssets = lazy(() => import('./pages/DepartmentAssets.jsx'));
const DepartmentAssetDetail = lazy(() => import('./pages/DepartmentAssetDetail.jsx'));
const DepartmentAmcDetail = lazy(() => import('./pages/DepartmentAmcDetail.jsx'));
const DepartmentLicenses = lazy(() => import('./pages/DepartmentLicenses.jsx'));
const HodApprovals = lazy(() => import('./pages/HodApprovals.jsx'));
const AdminApprovals = lazy(() => import('./pages/AdminApprovals.jsx'));
const MyAssets = lazy(() => import('./pages/MyAssets.jsx'));
const MyAssetDetail = lazy(() => import('./pages/MyAssetDetail.jsx'));
const MyAmcDetail = lazy(() => import('./pages/MyAmcDetail.jsx'));
const MyLicenses = lazy(() => import('./pages/MyLicenses.jsx'));
const AccessDenied = lazy(() => import('./pages/AccessDenied.jsx'));
const RemoteSessions = lazy(() => import('./pages/RemoteSessions.jsx'));
const Notices = lazy(() => import('./pages/Notices.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));

/** Requires login, and optionally one of the given roles. A role mismatch on a restricted page shows the
 * "Access denied" page in place of the record, rather than silently bouncing elsewhere - someone who
 * follows or types a direct URL they can't use should see why, not just land somewhere unexpected. */
const isITSupport = (user) => user?.role === 'support' && user?.department?.toLowerCase() === 'it';

function Guard({ roles, hallStaff, assetStaff, assetRead, amcRead, myAssets, myAssetsDash, supportStaff, noticesAccess, hodLicense, licenseCreate, vendorCreate, ticketsDash, amcDash, licenseDash, itSupport, children }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  const allowed =
    (roles && roles.includes(user.role)) ||
    (hallStaff && (user.role === 'admin' || user.is_hall_manager)) ||
    (assetStaff && (user.role === 'admin' || user.is_asset_manager)) ||
    // someone granted only "create assets" / "create AMC" / "create license" still needs to reach the Assets / AMC / License pages
    (assetRead && (user.role === 'admin' || user.is_asset_manager || user.can_create_assets || user.can_create_amc || user.can_create_license || user.can_create_vendor || isITSupport(user))) ||
    (amcRead && (user.role === 'admin' || user.is_asset_manager || user.can_create_amc)) ||
    // every signed-in role has their own "My Assets" - what's assigned to THEM personally
    (myAssets && !!user.role) ||
    // admin-granted "My Assets" permission
    (myAssetsDash && (user.role === 'admin' || user.is_asset_manager || user.can_create_assets || user.can_view_my_assets)) ||
    // a plain support member, or a HOD the admin has also made a support member
    (supportStaff && (user.role === 'support' || (user.role === 'hod' && user.is_support))) ||
    // system notices: admin always, a support member/Department-Support-HOD only with the permission the
    // admin separately granted them at support-user creation (or edit) - not automatic for the role
    (noticesAccess && (user.role === 'admin' || ((user.role === 'support' || (user.role === 'hod' && user.is_support)) && user.can_post_notices))) ||
    // HOD read-only view of a license detail (backend enforces department match)
    (hodLicense && user.role === 'hod') ||
    // someone granted "create license" can reach the license create form
    (licenseCreate && (user.role === 'admin' || user.is_asset_manager || user.can_create_license)) ||
    // someone granted "create vendor" can reach the vendor create form
    (vendorCreate && (user.role === 'admin' || user.is_asset_manager || user.can_create_vendor)) ||
    // dashboard access permissions for non-admin users
    (ticketsDash && (user.role === 'admin' || user.can_view_all_tickets)) ||
    (amcDash && (user.role === 'admin' || user.is_asset_manager || user.can_view_amc_dashboard)) ||
    (licenseDash && (user.role === 'admin' || user.is_asset_manager || user.can_view_license_dashboard)) ||
    (itSupport && isITSupport(user));
  if ((roles || hallStaff || assetStaff || assetRead || amcRead || myAssets || myAssetsDash || supportStaff || noticesAccess || hodLicense || licenseCreate || vendorCreate || ticketsDash || amcDash || licenseDash || itSupport) && !allowed) {
    return <AccessDenied />;
  }
  return children;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return <Navigate to={user ? homePathFor(user.role) : '/login'} replace />;
}

export default function App() {
  return (
    <ErrorBoundary>
    <Suspense fallback={<Loading />}>
    <NavTracker />
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Home />} />

      <Route
        element={
          <Guard>
            <Layout />
          </Guard>
        }
      >
        <Route path="/profile" element={<Profile />} />
        <Route path="/dashboard" element={<MyDashboard ticketsEndpoint="/api/tickets/mine" />} />
        <Route
          path="/support-dashboard"
          element={
            <Guard roles={['support']}>
              <MyDashboard
                endpoint="/api/dashboard/my-work"
                overdueEndpoint="/api/dashboard/my-overdue-timeline"
                ticketsEndpoint="/api/tickets/assigned"
                title="My Dashboard"
                subtitle="Tickets assigned to you, by the date they were raised"
                listPath="/assigned"
                empty="No tickets were assigned to you in this period."
                showRequester
                showAssignee={false}
              />
            </Guard>
          }
        />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/tickets/new" element={<NewTicket />} />
        <Route path="/tickets/:id" element={<TicketDetail />} />
        <Route path="/halls" element={<Halls />} />
        <Route path="/bookings" element={<MyBookings />} />

        <Route
          path="/assigned"
          element={
            <Guard roles={['admin']} supportStaff>
              <AssignedTickets />
            </Guard>
          }
        />

        <Route
          path="/department-dashboard"
          element={
            <Guard roles={['hod']}>
              <MyDashboard
                endpoint="/api/dashboard/department"
                overdueEndpoint="/api/dashboard/department-overdue-timeline"
                ticketsEndpoint="/api/tickets/department"
                title="Department Dashboard"
                subtitle="Every complaint raised by your department, by the date it was raised"
                listPath="/department-tickets"
                empty="No complaints were raised in your department in this period."
                showRequester
                showAssignee
              />
            </Guard>
          }
        />
        <Route
          path="/department-tickets"
          element={
            <Guard roles={['hod']}>
              <DepartmentTickets />
            </Guard>
          }
        />
        <Route
          path="/department-complaints"
          element={
            <Guard roles={['hod']}>
              <DepartmentComplaints />
            </Guard>
          }
        />
        <Route
          path="/department-approvals"
          element={
            <Guard roles={['hod']}>
              <HodApprovals />
            </Guard>
          }
        />

        <Route path="/admin" element={<Guard roles={['admin']}><AdminDashboard /></Guard>} />
        <Route path="/admin/tickets" element={<Guard roles={['admin']} ticketsDash><AdminTickets /></Guard>} />
        <Route path="/admin/approvals" element={<Guard roles={['admin']}><AdminApprovals /></Guard>} />
        <Route path="/admin/users" element={<Guard roles={['admin']} itSupport><AdminUsers /></Guard>} />
        <Route path="/admin/users/:id" element={<Guard roles={['admin']} itSupport><AdminUserDetail /></Guard>} />
        <Route path="/admin/categories" element={<Guard roles={['admin']}><AdminCategories /></Guard>} />
        <Route path="/admin/departments" element={<Guard roles={['admin']}><AdminDepartments /></Guard>} />
        <Route path="/admin/settings" element={<Guard roles={['admin']}><AdminSettings /></Guard>} />
        <Route path="/admin/mailboxes" element={<Guard roles={['admin']}><AdminMailboxes /></Guard>} />
        <Route path="/admin/inbox" element={<Guard roles={['admin']}><AdminInbox /></Guard>} />
        <Route path="/admin/logs" element={<Guard roles={['admin']}><AdminLogs /></Guard>} />
        <Route path="/admin/remote-sessions" element={<Guard roles={['admin']} supportStaff><RemoteSessions /></Guard>} />
        <Route path="/notices" element={<Guard noticesAccess><Notices /></Guard>} />
        <Route path="/admin/halls" element={<Guard hallStaff><AdminHalls /></Guard>} />
        <Route path="/admin/bookings" element={<Guard hallStaff><AdminBookings /></Guard>} />
        <Route path="/admin/vendors" element={<Guard vendorCreate><AdminVendors /></Guard>} />
        <Route path="/admin/vendors/new" element={<Guard vendorCreate><VendorForm /></Guard>} />
        <Route path="/admin/vendors/:id/edit" element={<Guard assetStaff><VendorForm /></Guard>} />
        <Route path="/admin/vendors/:id" element={<Guard vendorCreate><VendorDetail /></Guard>} />
        <Route path="/admin/assets" element={<Guard assetRead><AdminAssets /></Guard>} />
        <Route path="/admin/users-overview" element={<Guard assetRead><UsersAssetsOverview /></Guard>} />
        <Route path="/admin/assets/new" element={<Guard assetRead><AssetForm /></Guard>} />
        <Route path="/admin/assets/:id/edit" element={<Guard assetRead><AssetForm /></Guard>} />
        <Route path="/admin/assets/:id/history" element={<Guard assetRead><AssetHistory /></Guard>} />
        <Route path="/admin/assets/:id" element={<Guard assetRead><AssetDetail /></Guard>} />
        <Route path="/admin/amc" element={<Guard amcRead amcDash><AdminAMC /></Guard>} />
        <Route path="/admin/amc/new" element={<Guard amcRead><AMCForm /></Guard>} />
        <Route path="/admin/amc/:id/edit" element={<Guard amcRead><AMCForm /></Guard>} />
        <Route path="/admin/amc/:id/history" element={<Guard amcRead><AmcHistory /></Guard>} />
        <Route path="/admin/amc/:id" element={<Guard amcRead><AMCDetail /></Guard>} />
        <Route path="/admin/licenses" element={<Guard assetStaff><AdminLicenses /></Guard>} />
        <Route path="/admin/licenses/dashboard" element={<Guard licenseDash><LicenseDashboard /></Guard>} />
        <Route path="/admin/licenses/new" element={<Guard licenseCreate><LicenseForm /></Guard>} />
        <Route path="/admin/licenses/:id/edit" element={<Guard assetStaff><LicenseForm /></Guard>} />
        <Route path="/admin/licenses/:id/history" element={<Guard assetStaff><LicenseHistory /></Guard>} />
        <Route path="/admin/licenses/:id" element={<Guard assetStaff hodLicense><LicenseDetail /></Guard>} />
        <Route path="/department-assets" element={<Guard roles={['hod']}><DepartmentAssets /></Guard>} />
        <Route path="/department-assets/assets/:id" element={<Guard roles={['hod']}><DepartmentAssetDetail /></Guard>} />
        <Route path="/department-assets/amc/:id" element={<Guard roles={['hod']}><DepartmentAmcDetail /></Guard>} />
        <Route path="/department-licenses" element={<Guard roles={['hod']}><DepartmentLicenses /></Guard>} />
        <Route path="/my-assets" element={<Guard myAssets><MyAssets /></Guard>} />
        <Route path="/my-assets/amc" element={<Guard myAssets><MyAssets /></Guard>} />
        <Route path="/my-assets/licenses" element={<Guard myAssets><MyLicenses /></Guard>} />
        <Route path="/my-assets/assets/:id" element={<Guard myAssets><MyAssetDetail /></Guard>} />
        <Route path="/my-assets/amc/:id" element={<Guard myAssets><MyAmcDetail /></Guard>} />
        <Route path="*" element={<NotFound />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}
