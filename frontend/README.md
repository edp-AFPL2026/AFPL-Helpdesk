# Aakar Foundry Helpdesk: Frontend (React + Vite)

```bash
npm install
npm run dev        # http://localhost:5173 (proxies /api and /media to http://localhost:8000)
npm run build      # production build in dist/
```

Production: copy `.env.example` to `.env`, set `VITE_API_URL=https://your-api-domain`, then build.

```
src/
  api.js                 fetch wrapper (JWT, JSON / multipart / form), error messages
  auth.jsx               login state + role-based home page
  App.jsx                routes and role guards
  styles.css             Aakar Foundry theme (blue #3A609C, red accent #D93029)
  components/            Layout, ui helpers, TicketTable, MonthCalendar, BookingTable, RemotePanel
  pages/
    Login, Signup, Profile
    TicketLists (My Tickets, Assigned to Me), NewTicket, TicketDetail
    Halls (calendar + booking request), MyBookings
    AdminDashboard, AdminTickets, AdminUsers, AdminHalls, AdminBookings
```
