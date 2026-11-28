export type UserRole = 'cargo_owner' | 'vessel_operator' | 'port_operator' | 'admin';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  organization: string;
  role: UserRole;
  createdAt: string;
}

export type PortOperationalStatus = 'Open' | 'Restricted' | 'Closed';
export type PortLoadingReadiness = 'Ready' | 'Limited' | 'Halted';

export interface Port {
  id: string;
  name: string;
  code: string;
  state: string;
  operationalStatus: PortOperationalStatus;
  supportedCategories: string[];
  handlingEquipment: string[];
  berthsAvailable: number;
  totalBerths: number;
  loadingReadiness: PortLoadingReadiness;
  updatedAt: string;
}

export type TemperatureRequirement = 'Ambient' | 'Chilled (2-8C)' | 'Frozen (-18C)';

export type CargoStatus =
  | 'Registered'
  | 'Requested'
  | 'Proposed'
  | 'Booked'
  | 'Loading'
  | 'Loaded'
  | 'In Transit'
  | 'Delivered'
  | 'Specialist Review';

export interface Cargo {
  id: string;
  ownerId: string;
  ownerName: string;
  cargoName: string;
  commodityType: string;
  weightTonnes: number;
  volumeM3: number;
  originPort: string;
  destinationPort: string;
  readyDate: string;
  deliveryDeadline: string;
  temperatureReq: TemperatureRequirement;
  isHazardous: boolean;
  specialHandling: string;
  status: CargoStatus;
  createdAt: string;
}

export type VesselAvailability = 'Available' | 'On Voyage' | 'Maintenance';

export interface Vessel {
  id: string;
  operatorId: string;
  operatorName: string;
  vesselName: string;
  vesselType: string;
  capacityTonnes: number;
  capacityVolumeM3: number;
  supportedCargoTypes: string[];
  refrigerated: boolean;
  handlingCapabilities: string[];
  homePort: string;
  availabilityStatus: VesselAvailability;
  createdAt: string;
}

export type VoyageStatus = 'Planned' | 'Loading' | 'In Transit' | 'Completed' | 'Cancelled';

export interface Voyage {
  id: string;
  vesselId: string;
  vesselName: string;
  operatorId: string;
  originPort: string;
  destinationPort: string;
  departureDate: string;
  arrivalDate: string;
  returnDepartureDate: string;
  returnArrivalDate: string;
  availableCapacityTonnes: number;
  availableVolumeM3: number;
  allocatedTonnes: number;
  allocatedVolumeM3: number;
  returnAllocatedTonnes: number;
  returnAllocatedVolumeM3: number;
  status: VoyageStatus;
  createdAt: string;
}

export type BookingLeg = 'outbound' | 'return';
export type BookingStatus =
  | 'Requested'
  | 'Proposed'
  | 'Confirmed'
  | 'Rejected'
  | 'Loading'
  | 'Loaded'
  | 'In Transit'
  | 'Delivered';

export type PaymentMethodType = 'UPI_QR' | 'NEFT_RTGS';
export type BookingPaymentStatus = 'Unpaid' | 'Submitted' | 'Paid';

export interface OperatorPaymentProfile {
  operatorId: string;
  payeeName: string;
  upiId: string;
  bankName: string;
  accountNumberMasked: string;
  ifscCode: string;
  preferredMethod: PaymentMethodType;
  customQrDataUrl?: string | null;
  updatedAt: string;
}

export interface Booking {
  id: string;
  voyageId: string;
  cargoId: string;
  ownerId: string;
  operatorId: string;
  leg: BookingLeg;
  weightTonnes: number;
  volumeM3: number;
  status: BookingStatus;
  coastalRequired?: boolean;
  hasShippingInstructions?: boolean;
  freightAmountInr?: number;
  paymentStatus?: BookingPaymentStatus;
  paymentMethod?: PaymentMethodType | null;
  paymentReference?: string | null;
  paidAt?: string | null;
  cargoName?: string;
  commodityType?: string;
  ownerName?: string;
  originPort?: string;
  destinationPort?: string;
  deliveryDeadline?: string;
  vesselName?: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  details: string;
  createdAt: string;
}

export interface RejectedCargoItem {
  cargo: Cargo;
  reasons: string[];
}

export interface LegOptimizationResult {
  leg: BookingLeg;
  originPort: string;
  destinationPort: string;
  departureDate: string;
  arrivalDate: string;
  totalCapacityTonnes: number;
  totalVolumeM3: number;
  alreadyAllocatedTonnes: number;
  alreadyAllocatedVolumeM3: number;
  recommendedCargo: Cargo[];
  recommendedTonnes: number;
  recommendedVolumeM3: number;
  totalAllocatedTonnes: number;
  totalAllocatedVolumeM3: number;
  remainingTonnes: number;
  remainingVolumeM3: number;
  utilizationPct: number;
  volumeUtilizationPct: number;
  rejectedCargo: RejectedCargoItem[];
}

export interface VoyageOptimizationResult {
  voyageId: string;
  vesselName: string;
  outbound: LegOptimizationResult;
  returnLeg: LegOptimizationResult;
  roundTripUtilizationPct: number;
  roundTripAllocatedTonnes: number;
  roundTripCapacityTonnes: number;
  generatedAt: string;
}

export const COMMODITY_TYPES = [
  'Rice & Grains',
  'Textiles',
  'Machinery',
  'Spices',
  'Coir & Rubber',
  'Frozen Seafood',
  'Chemicals',
  'Construction Materials',
  'General Cargo',
] as const;

export const HANDLING_CAPABILITIES = [
  'Container Gantry',
  'Palletized Forklift',
  'Heavy Lift Crane',
  'Bulk Bag Conveyor',
  'Reefer Plug-In',
] as const;
