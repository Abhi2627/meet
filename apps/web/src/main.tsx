import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import HomePage from './pages/HomePage';
import RoomPage from './pages/RoomPage';
import InterviewSetupPage from './pages/InterviewSetupPage';
import InterviewPage from './pages/InterviewPage';
import InterviewReportPage from './pages/InterviewReportPage';
import AssessmentSetupPage from './pages/AssessmentSetupPage';
import AssessmentPage from './pages/AssessmentPage';
import AssessmentResultsPage from './pages/AssessmentResultsPage';
import JobSetupPage from './pages/JobSetupPage';
import RecruiterHomePage from './pages/RecruiterHomePage';
import ApplyPage from './pages/ApplyPage';
import ApplicationStatusPage from './pages/ApplicationStatusPage';
import JobDashboardPage from './pages/JobDashboardPage';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/room/:roomId" element={<RoomPage />} />
        <Route path="/interviews/new" element={<InterviewSetupPage />} />
        <Route path="/interview/:id" element={<InterviewPage />} />
        <Route path="/interviews/:id/report" element={<InterviewReportPage />} />
        <Route path="/assessments/new" element={<AssessmentSetupPage />} />
        <Route path="/assessment/:id" element={<AssessmentPage />} />
        <Route path="/assessments/:id/results" element={<AssessmentResultsPage />} />
        <Route path="/recruiter" element={<RecruiterHomePage />} />
        <Route path="/jobs/new" element={<JobSetupPage />} />
        <Route path="/apply/:id" element={<ApplyPage />} />
        <Route path="/application/:appId" element={<ApplicationStatusPage />} />
        <Route path="/jobs/:id/dashboard" element={<JobDashboardPage />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
