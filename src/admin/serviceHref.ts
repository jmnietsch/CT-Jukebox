/**
 * The service in ChurchTools' Dienstplan (churchservice), filtered to this one event, from
 * where its Ablaufplan opens with one click. The agenda view itself has no per-event address
 * (#AgendaView/ shows the last opened one); `date` and `searchEntry:#<id>` are read by the
 * Dienstplan's list view (cs_listview.js).
 */
export function serviceHref(ctBase: string, eventId: number, date: string): string {
    const base = ctBase.replace(/\/$/, '');
    return `${base}/?q=churchservice&date=${encodeURIComponent(date)}#ListView/searchEntry:%23${eventId}`;
}
