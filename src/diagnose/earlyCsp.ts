/**
 * Side-effect module: imported first in page.ts so CSP violations are captured as early as
 * a module script can run. Anything blocked before this runs (e.g. the bundle itself) only
 * shows in the DevTools console.
 */
import { toViolationRecord, type ViolationLike, type ViolationRecord } from './csp';

const records: ViolationRecord[] = [];
const listeners = new Set<(all: ViolationRecord[]) => void>();

function push(record: ViolationRecord) {
    records.push(record);
    for (const l of listeners) l(records);
}

document.addEventListener('securitypolicyviolation', (event) => {
    push(toViolationRecord(event as unknown as ViolationLike, 'event'));
});

// Second net: ReportingObserver also sees report-only violations in Chromium.
interface ReportLike {
    type: string;
    body?: ViolationLike;
}
const RO = (
    window as unknown as {
        ReportingObserver?: new (cb: (reports: ReportLike[]) => void, opts: object) => { observe(): void };
    }
).ReportingObserver;
if (RO) {
    try {
        new RO(
            (reports) => {
                for (const r of reports) {
                    if (r.type === 'csp-violation' && r.body) push(toViolationRecord(r.body, 'report'));
                }
            },
            { types: ['csp-violation'], buffered: true },
        ).observe();
    } catch {
        // Not supported with these options; the DOM event above still works.
    }
}

export function violations(): ViolationRecord[] {
    return records;
}

export function onViolation(listener: (all: ViolationRecord[]) => void): void {
    listeners.add(listener);
}
