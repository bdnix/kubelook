import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter } from 'react-router';
import { ApiError, type ApiClient } from './api/client';
import { ApiContext, appClient } from './api/context';
import { AppRoutes } from './features/shell/routes';

function newQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // 4xx answers are final, and the server has just tried a cluster it calls unreachable; only network and
        // server failures are worth another try.
        retry: (count, error) =>
          count < 2 &&
          !(
            error instanceof ApiError &&
            ((error.status < 500 && error.status > 0) || error.code === 'cluster_unreachable')
          ),
        refetchOnWindowFocus: false,
      },
    },
  });
}

export function App({
  client,
  router: Router = BrowserRouter,
}: {
  client?: ApiClient;
  /** The demo page keeps its address to itself. */
  router?: ComponentType<{ children: ReactNode }>;
}) {
  const [queryClient] = useState(newQueryClient);
  const [defaultClient] = useState(() => appClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={client ?? defaultClient}>
        <Router>
          <AppRoutes />
        </Router>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}
