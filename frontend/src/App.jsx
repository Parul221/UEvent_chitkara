
import React from "react";
import { BrowserRouter as Router, Routes, Route } from "react-router-dom";

import Home from "./pages/Home";
import StudentLogin from "./pages/StudentLogin";
import StudentRegister from "./pages/StudentRegister";
import Otp from "./pages/Otp";

import ClubLogin from "./pages/ClubLogin";
import ClubRegister from "./pages/ClubRegister";
import ClubDashboard from "./pages/ClubDashboard";

import Clubs from "./pages/Clubs";
import ClubDetails from "./pages/ClubDetails";
import About from "./pages/About";
import Liveupdates from "./pages/Liveupdates";
import Members from "./pages/Members";
import MemberDetails from "./pages/MemberDetails";
import Events from "./pages/Events";
import Profile from "./pages/Profile";
import AdminPanel from "./pages/AdminPanel";

function App() {
  return (
    <Router>
      <Routes>
        {/* Student entry */}
        <Route path="/" element={<StudentLogin />} />
        <Route path="/login" element={<StudentLogin />} />
        <Route path="/register" element={<StudentRegister />} />
        <Route path="/otp" element={<Otp />} />

        {/* Main student website */}
        <Route path="/home" element={<Home />} />

        {/* Club entry and dashboard */}
        <Route path="/club-login" element={<ClubLogin />} />
        <Route path="/club-register" element={<ClubRegister />} />
        <Route path="/club-dashboard" element={<ClubDashboard />} />

        {/* Other existing pages */}
        <Route path="/clubs" element={<Clubs />} />
        <Route path="/clubs/:id" element={<ClubDetails />} />
        <Route path="/about" element={<About />} />
        <Route path="/live-updates" element={<Liveupdates />} />
        <Route path="/events" element={<Events />} />
        <Route path="/members" element={<Members />} />
        <Route path="/members/:id" element={<MemberDetails />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/admin" element={<AdminPanel />} />
      </Routes>
    </Router>
  );
}

export default App;
