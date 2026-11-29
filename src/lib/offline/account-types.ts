/** Private, per-account saved projection. Never put this in HTML or Cache Storage. */
export interface OfflineCapability {
  schema: 1;
  subject: string;
  site: string;
  orgId: string;
  propertyId: string;
  property: { name: string; slug: string; lat: number; lng: number; zoom: number };
  permissions: { canEditAny: boolean; canEditOwn: boolean; canCreate: boolean };
  items: Array<{
    id: string; name: string; status: 'active' | 'planned' | 'damaged' | 'removed';
    latitude: number; longitude: number; item_type_id: string; created_by: string | null;
  }>;
  types: Array<{ id: string; name: string; icon: { set: string; name: string } | null }>;
  issuedAt: number;
  expiresAt: number;
  pendingCount: number;
}

export interface OfflineCapabilityRecord extends OfflineCapability {
  id: string;
  sessionFingerprint: string;
}

export interface OfflineItemEdit {
  name: string;
  status: OfflineCapability['items'][number]['status'];
  latitude: number;
  longitude: number;
}
