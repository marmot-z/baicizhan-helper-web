import LearningAgentStudy from '../pages/LearningAgentStudy';
import LearningAgentSummary from '../pages/LearningAgentSummary';
import LearningAgentSummaryHistory from '../pages/LearningAgentSummaryHistory';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { ROUTES } from '../constants';
import {
  Home,
  Login,
  AccountGuide,
  Dashboard,
  Search,
  SelectStudyPlan,
  SelectWordBook,
  SwitchStudyBook,
  StudyCalendar,
  StudyView,
  WordBook,
  WordDetail,
  VipCenter,
  PaymentPage,
  StudyStatistics,
  StudyMidView,
  SpellView,
  ReviewPage,
  CurrentBookWordList,
  Feedback,
  Settings,
  LearningAgent,
} from '../pages';
import { ProtectedRoute, PublicRoute } from '../components/RouteGuards';
import MainLayout from '../layouts/MainLayout';
import LearningAgentRoute from '../components/LearningAgentRoute';

// 路由配置
export const router = createBrowserRouter([
  { path: '/page/learning-agent/study', element: <ProtectedRoute><LearningAgentRoute><LearningAgentStudy /></LearningAgentRoute></ProtectedRoute> },
  { path: '/page/learning-agent/summaries', element: <ProtectedRoute><LearningAgentSummaryHistory /></ProtectedRoute> },
  { path: '/page/learning-agent/summaries/:sessionId', element: <ProtectedRoute><LearningAgentSummary /></ProtectedRoute> },
  {
    path: ROUTES.HOME,
    element: <Home />,
  },
  {
    path: ROUTES.LOGIN,
    element: (
      <PublicRoute>
        <Login />
      </PublicRoute>
    ),
  },
  {
    path: ROUTES.ACCOUNT_GUIDE,
    element: <AccountGuide />,
  },
  {
    element: (
      <ProtectedRoute>
        <MainLayout />
      </ProtectedRoute>
    ),
    children: [
      {
        path: ROUTES.DASHBOARD,
        element: <Dashboard />,
      },
      {
        path: ROUTES.ALL_BOOKS,
        element: <SelectWordBook />,
      },
      {
        path: ROUTES.SWITCH_STUDY_BOOK,
        element: <SwitchStudyBook />,
      },
      {
        path: ROUTES.SEARCH,
        element: <Search />,
      },
      {
        path: ROUTES.CREATE_STUDY_PLAN,
        element: <SelectStudyPlan />,
      },
      {
        path: ROUTES.STUDY_CALENDAR,
        element: <StudyCalendar />,
      },
      {
        path: ROUTES.WORD_BOOK,
        element: <WordBook />,
      },
      {
        path: ROUTES.WORD_DETAIL,
        element: <WordDetail />,
      },
      {
        path: ROUTES.STUDY_STATISTICS,
        element: <StudyStatistics />,
      },
      {
        path: ROUTES.STUDY_MID,
        element: <StudyMidView />,
      },
      {
        path: ROUTES.WORD_LIST,
        element: <CurrentBookWordList />,
      },
      {
        path: ROUTES.VIP_CENTER,
        element: <VipCenter />,
      },
      {
        path: ROUTES.FEEDBACK,
        element: <Feedback />,
      },
      {
        path: ROUTES.SETTINGS,
        element: <Settings />,
      },
      {
        path: ROUTES.LEARNING_AGENT,
        element: <LearningAgentRoute><LearningAgent /></LearningAgentRoute>,
      },
    ],
  },
  {
    path: ROUTES.STUDY_VIEW,
    element: (
      <ProtectedRoute>
        <StudyView />
      </ProtectedRoute>
    ),
  },
  {
    path: ROUTES.SPELL_VIEW,
    element: (
      <ProtectedRoute>
        <SpellView />
      </ProtectedRoute>
    ),
  },
  {
    path: ROUTES.REVIEW_VIEW,
    element: (
      <ProtectedRoute>
        <ReviewPage />
      </ProtectedRoute>
    ),
  },
  {
    path: ROUTES.PAYMENT_PAGE,
    element: (
      <ProtectedRoute>
        <PaymentPage />
      </ProtectedRoute>
    ),
  },
  {
    path: '*',
    element: <Navigate to={ROUTES.HOME} replace />,
  },
]);
