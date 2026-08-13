import { defineMasterDataConfig } from '@/features/master-data/engine/types'

/**
 * Suppliers. DP-01 M05, the first config the engine renders.
 *
 * This file is the whole entity. There is no SupplierPage — if adding the
 * second entity (grades, machines, shifts, workers, scrap reasons, tolerance
 * rules) needs anything outside `configs/`, the engine is wrong and the engine
 * is what should change.
 *
 * ---------------------------------------------------------------------------
 * WHY is_active IS NOT IN `fields`
 * ---------------------------------------------------------------------------
 *
 * Retiring a supplier is not editing a supplier. As a checkbox on the form it
 * would sit next to the phone number and be flipped by the same distracted
 * click that corrects a typo — and its consequence is that the supplier
 * silently vanishes from the Goods In picker while a lorry is at the gate.
 *
 * So it is an explicit action on the row, with its own confirmation, and
 * `defineMasterDataConfig` rejects any config that lists `activeField` among
 * its editable fields.
 */
export const supplierConfig = defineMasterDataConfig({
  table: 'supplier',
  titleKey: 'suppliers.title',
  straplineKey: 'suppliers.strapline',
  addLabelKey: 'suppliers.add',
  nameField: 'name',
  activeField: 'is_active',
  orderBy: 'name',

  fields: [
    {
      key: 'name',
      labelKey: 'suppliers.name',
      kind: 'text',
      required: true,
      inList: true,
    },
    {
      key: 'contact_person',
      labelKey: 'suppliers.contactPerson',
      kind: 'text',
      inList: true,
    },
    {
      key: 'phone',
      labelKey: 'suppliers.phone',
      kind: 'tel',
      inList: true,
      mono: true,
    },
    {
      // National Tax Number. Monospace because it is matched character by
      // character against an invoice, which is the same reason weights are.
      key: 'ntn',
      labelKey: 'suppliers.ntn',
      kind: 'text',
      inList: true,
      mono: true,
      hintKey: 'suppliers.ntnHint',
    },
    {
      key: 'address',
      labelKey: 'suppliers.address',
      kind: 'multiline',
    },
    {
      key: 'notes',
      labelKey: 'suppliers.notes',
      kind: 'multiline',
      hintKey: 'suppliers.notesHint',
    },
  ],
})
