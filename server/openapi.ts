export const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: 'RoadGuard Predictive AI — REST API',
    version: '1.0.0',
    description:
      'REST API for road damage computer vision inspection, severity assessment, GIS mapping, predictive deterioration triage, work-order prioritization, and reporting.',
  },
  servers: [{ url: '/api', description: 'Primary Application API' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'Session token returned by /api/auth/login or /api/auth/register',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        summary: 'Service health and AI model configuration status',
        security: [],
        responses: { '200': { description: 'Healthy status payload' } },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new user account (first user claims Admin role)',
        security: [],
        responses: { '201': { description: 'Account created with session token' } },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate with email and password',
        security: [],
        responses: { '200': { description: 'Authenticated user profile and bearer token' } },
      },
    },
    '/auth/logout': {
      post: {
        summary: 'Revoke active session token',
        responses: { '200': { description: 'Session revoked' } },
      },
    },
    '/dashboard/metrics': {
      get: {
        summary: 'Compute live dashboard metrics directly from database records',
        responses: { '200': { description: 'Aggregated KPIs, severity breakdown, and trends' } },
      },
    },
    '/inspections/analyze-image': {
      post: {
        summary: 'Validate image magic bytes, run CV road-damage detection, score severity, and optionally save inspection',
        responses: { '200': { description: 'Bounding boxes, defects, severity, risk score, and saved record' } },
      },
    },
    '/inspections/analyze-video': {
      post: {
        summary: 'Analyze sampled video keyframes with bounding-box aggregation across timestamps',
        responses: { '201': { description: 'Saved video inspection record with frame-level results' } },
      },
    },
    '/inspections': {
      get: {
        summary: 'Paginated inspection history with severity, status, date, and search filters',
        responses: { '200': { description: 'Paginated inspection records' } },
      },
    },
    '/inspections/{id}': {
      get: { summary: 'Get single inspection with defects and weather context', responses: { '200': { description: 'Inspection detail' } } },
      patch: { summary: 'Update human verification, reviewer notes, repair status, or manual GPS coordinates', responses: { '200': { description: 'Updated inspection' } } },
      delete: { summary: 'Delete inspection record (Admin only)', responses: { '200': { description: 'Deleted' } } },
    },
    '/map/incidents': {
      get: {
        summary: 'List geolocated inspections for Leaflet GIS map (never fabricates missing coordinates)',
        responses: { '200': { description: 'Geolocated inspection markers and unmapped count' } },
      },
    },
    '/predictions': {
      get: {
        summary: 'Evaluate road segments for longitudinal deterioration forecasts or provisional risk triage',
        responses: { '200': { description: 'Segment prediction assessments' } },
      },
    },
    '/work-orders': {
      get: { summary: 'List prioritized maintenance work orders', responses: { '200': { description: 'Work orders list' } } },
      post: { summary: 'Create prioritized work order (Admin/Inspector)', responses: { '201': { description: 'Created work order' } } },
    },
    '/work-orders/{id}': {
      patch: { summary: 'Update work order status, assignee, or notes with audit trail (Admin/Inspector)', responses: { '200': { description: 'Updated work order' } } },
    },
    '/weather': {
      get: { summary: 'Fetch contextual weather observation from Open-Meteo for validated coordinates', responses: { '200': { description: 'Contextual weather payload' } } },
    },
    '/reports/export.csv': {
      get: { summary: 'Export authorized filtered inspection records to sanitized CSV', responses: { '200': { description: 'CSV file download' } } },
    },
    '/notifications': {
      get: { summary: 'Retrieve in-app alerts for current user', responses: { '200': { description: 'Notification list' } } },
    },
    '/settings': {
      get: { summary: 'Read platform detection, priority, predictive, and map configuration', responses: { '200': { description: 'Settings object' } } },
      patch: { summary: 'Update platform configuration (Admin only)', responses: { '200': { description: 'Updated settings' } } },
    },
  },
};
