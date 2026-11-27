import type { Cargo } from './types';

export function isCoastalPilotCargo(cargo: Pick<Cargo, 'isHazardous' | 'temperatureReq' | 'commodityType'>) {
  return !cargo.isHazardous && cargo.temperatureReq === 'Ambient' &&
    !['Chemicals', 'Frozen Seafood'].includes(cargo.commodityType);
}

export type CoastalActor = 'carrier' | 'origin' | 'destination' | 'receiver';

export const coastalSteps = [
  { id: 'documents', title: 'Carrier checks documents', actor: 'carrier', button: 'Record document review' },
  { id: 'gate_in', title: 'Origin terminal receives cargo', actor: 'origin', button: 'Record gate-in' },
  { id: 'loaded', title: 'Cargo loaded on vessel', actor: 'origin', button: 'Record loading' },
  { id: 'sailed', title: 'Vessel departs', actor: 'carrier', button: 'Record departure' },
  { id: 'arrived', title: 'Vessel arrives', actor: 'carrier', button: 'Record arrival' },
  { id: 'released', title: 'Destination terminal hands cargo over', actor: 'destination', button: 'Record release and gate-out' },
  { id: 'received', title: 'Consignee confirms receipt', actor: 'receiver', button: 'Confirm receipt' },
] as const satisfies ReadonlyArray<{ id: string; title: string; actor: CoastalActor; button: string }>;

export type CoastalStep = typeof coastalSteps[number]['id'];

export interface CoastalField {
  id: string;
  label: string;
  type?: 'text' | 'email' | 'date' | 'number';
  optional?: boolean;
  options?: readonly string[];
  when?: { field: string; value: string };
  help?: string;
}

export const consignmentFields: readonly CoastalField[] = [
  { id: 'consignor', label: 'Consignor legal name' },
  { id: 'consignorGstin', label: 'Consignor GSTIN', optional: true },
  { id: 'dispatchAddress', label: 'Dispatch address' },
  { id: 'dispatchPin', label: 'Dispatch PIN code' },
  { id: 'consignee', label: 'Consignee legal name' },
  { id: 'consigneeGstin', label: 'Consignee GSTIN', optional: true },
  { id: 'consigneeEmail', label: 'Receiving representative’s Sagar Setu email', type: 'email', help: 'Share the private claim code only with the representative you have authorised.' },
  { id: 'deliveryAddress', label: 'Final delivery or pickup address' },
  { id: 'deliveryPin', label: 'Delivery PIN code' },
  { id: 'description', label: 'Goods and packaging description', help: 'Use the description on your movement document. Example: 200 sealed bags of rice.' },
  { id: 'hsn', label: 'HSN from movement document', optional: true },
  { id: 'packages', label: 'Number of packages', type: 'number' },
  { id: 'packing', label: 'Handling form', options: ['Bagged, crated or palletised', 'Dry container'] },
  { id: 'container', label: 'Container number', when: { field: 'packing', value: 'Dry container' } },
  { id: 'seal', label: 'Seal number', when: { field: 'packing', value: 'Dry container' } },
  { id: 'vgm', label: 'Verified gross mass (kg)', type: 'number', when: { field: 'packing', value: 'Dry container' } },
  { id: 'documentType', label: 'Movement document type', options: ['Tax invoice', 'Bill of supply', 'Delivery challan'] },
  { id: 'documentNumber', label: 'Invoice / bill / challan number' },
  { id: 'documentDate', label: 'Movement document date', type: 'date' },
  { id: 'value', label: 'Consignment value (INR)', type: 'number' },
  { id: 'movementReason', label: 'Reason for movement', options: ['Supply', 'Stock transfer / own use', 'Job work', 'Sales return', 'Other domestic movement'] },
  { id: 'ewayStatus', label: 'E-way bill applicability', options: ['E-way bill recorded', 'Not applicable'] },
  { id: 'ewayNumber', label: '12-digit e-way bill number', when: { field: 'ewayStatus', value: 'E-way bill recorded' } },
  { id: 'ewayReason', label: 'Basis for e-way bill not being applicable', when: { field: 'ewayStatus', value: 'Not applicable' } },
];

export const handoffFields: Record<CoastalStep, readonly CoastalField[]> = {
  documents: [
    { id: 'vesselRegistry', label: 'Vessel registration or IMO number' },
    { id: 'carrierBooking', label: 'Carrier booking or shipping instruction reference' },
    { id: 'customsProcedure', label: 'Customs procedure confirmed for this sailing', options: ['Bill of coastal goods', 'Coastal manifest', 'Exemption or alternative procedure'] },
    { id: 'customsReference', label: 'Customs document number or confirmed exemption / procedure reference' },
  ],
  gate_in: [
    { id: 'terminal', label: 'Origin terminal' },
    { id: 'gateIn', label: 'Gate-in pass, cart ticket or terminal receipt reference' },
    { id: 'vehicle', label: 'Inbound vehicle registration', optional: true },
  ],
  loaded: [{ id: 'loadingTally', label: 'Loading tally or terminal loading reference' }],
  sailed: [
    { id: 'transportType', label: 'Carrier transport document type', options: ['Bill of lading', 'Sea waybill', 'Other carrier transport document'] },
    { id: 'transportNumber', label: 'Carrier transport document number' },
    { id: 'seaEwayNumber', label: 'Sea leg e-way bill number, if replaced or issued for this leg', optional: true },
    { id: 'departure', label: 'Vessel departure / agent record reference' },
  ],
  arrived: [
    { id: 'terminal', label: 'Destination terminal' },
    { id: 'arrival', label: 'Arrival or discharge record reference' },
  ],
  released: [
    { id: 'deliveryOrder', label: 'Carrier delivery order or approved release document number' },
    { id: 'gateOut', label: 'Terminal delivery ticket / gate-out reference' },
    { id: 'collector', label: 'Authorised collector or collecting company' },
    { id: 'vehicle', label: 'Outbound vehicle registration', optional: true },
    { id: 'releaseBasis', label: 'External release checks recorded', help: 'Record any applicable Customs/terminal release reference and how collector authority was checked.' },
  ],
  received: [
    { id: 'receipt', label: 'Goods receipt / proof of delivery reference' },
    { id: 'condition', label: 'Condition on receipt', options: ['Received in full', 'Received with damage or shortage'] },
    { id: 'exception', label: 'Damage or shortage details', when: { field: 'condition', value: 'Received with damage or shortage' } },
  ],
};

export function isCoastalFieldVisible(field: CoastalField, values: Record<string, string>) {
  return !field.when || values[field.when.field] === field.when.value;
}

export interface CoastalHandoff {
  step: CoastalStep;
  actorName: string;
  references: Record<string, string>;
  recordedAt: string;
}

export interface CoastalRecord {
  id: string;
  cargoName: string;
  commodityType: string;
  originPort: string;
  destinationPort: string;
  vesselName: string;
  consignorOrganization: string;
  weightTonnes: number;
  details: Record<string, string> | null;
  events: CoastalHandoff[];
  canEdit: boolean;
  canInvite: boolean;
  consigneeClaimed: boolean;
  nextAction: CoastalStep | null;
}
