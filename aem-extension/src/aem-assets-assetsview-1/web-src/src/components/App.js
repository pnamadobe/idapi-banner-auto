/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 */

import React, { useState, useEffect } from 'react';
import ErrorBoundary from 'react-error-boundary';
import ExtensionRegistration from './ExtensionRegistration';
import ModalIndesignBannersGeneration from './ModalIndesignBannersGeneration';

export function resolveHashRoute(hash = '') {
  const clean = String(hash || '').replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
  if (clean === 'modal-indesign-banners-generation') {
    return 'modal-indesign-banners-generation';
  }
  return 'index';
}

function App() {
  const [route, setRoute] = useState(() =>
    resolveHashRoute(typeof window !== 'undefined' && window.location ? window.location.hash : '')
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onHashChange = () => setRoute(resolveHashRoute(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <ErrorBoundary onError={onError} FallbackComponent={fallbackComponent}>
      {route === 'modal-indesign-banners-generation' ? (
        <ModalIndesignBannersGeneration />
      ) : (
        <ExtensionRegistration />
      )}
    </ErrorBoundary>
  );

  function onError() {}

  function fallbackComponent({ componentStack, error }) {
    return (
      <React.Fragment>
        <h1 style={{ textAlign: 'center', marginTop: '20px' }}>
          Extension rendering error
        </h1>
        <pre>{`${componentStack}\n${error.message}`}</pre>
      </React.Fragment>
    );
  }
}

export default App;
