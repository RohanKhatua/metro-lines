import { useCallback, useEffect, useRef, useState } from 'react';
import { platform } from '../platform/index.ts';
import { formatPassport, type Passport, parsePassport, stamp } from '../trip/passport.ts';

const KEY = 'metro-lines:passport';

/** The local date, so a late ride isn't stamped for tomorrow. */
const today = () => new Date().toLocaleDateString('en-CA');

export function usePassport() {
  const [passport, setPassport] = useState<Passport>({});
  const loaded = useRef<Promise<Passport> | null>(null);

  useEffect(() => {
    loaded.current ??= platform.load(KEY).then(parsePassport);
    void loaded.current.then(setPassport);
  }, []);

  /** Adds stamps, after any already saved have been read. */
  const add = useCallback((ids: string[]) => {
    loaded.current = (loaded.current ?? platform.load(KEY).then(parsePassport)).then((before) => {
      const next = stamp(before, ids, today());
      if (next !== before) {
        platform.save(KEY, formatPassport(next));
        setPassport(next);
      }
      return next;
    });
  }, []);

  return { passport, add };
}
