import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { pushPath } from './navStack.js';

/** Mounts invisibly inside the Router — records every pathname+search change into the session stack. */
export default function NavTracker() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    pushPath(pathname + (search || ''));
  }, [pathname, search]);
  return null;
}
