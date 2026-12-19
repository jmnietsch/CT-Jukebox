import { churchtoolsClient } from '@churchtools/churchtools-client';
import type { CtApi } from './ctSource';

/** The real client, typed as the subset the catalog needs. */
export const ctApi: CtApi = churchtoolsClient;
