type StoreRecord = Record<string, unknown>;

export function buildActivityStoreNames(...sources: StoreRecord[][]) {
  const names = new Map<string, string>();
  for (const records of sources) {
    for (const record of records) {
      const id = record.storeId ?? record.merchantId ?? record.id;
      const name = [record.displayName, record.storeName, record.businessName, record.name]
        .find((value): value is string => typeof value === 'string' && !!value.trim());
      if (typeof id === 'string' && name) names.set(id, name.trim());
    }
  }
  return names;
}

const adminActions: Record<string, string> = {
  admin_booking_approved: 'Booking approved',
  admin_booking_deleted: 'Booking deleted',
  admin_booking_payment_link_created: 'Booking payment link generated',
  store_payout_account_updated: 'Settlement account updated',
  store_payment_routing_repaired: 'Settlement routing repaired',
  store_profile_edit: 'Store profile updated',
};

export function adminActivityLabel(action: string) {
  return adminActions[action] ?? action.replace(/[_-]+/g, ' ').replace(/^./, value => value.toUpperCase());
}
