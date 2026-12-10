//! Contract events (PRD §3.3/§3.4).
//!
//! Every event's first topic is its snake_case name, followed by the fields
//! marked `#[topic]`. Remaining fields go into the event data map keyed by
//! field name. The backend indexer decodes these topics and maps; the exact
//! layout is documented in the crate README.
use soroban_sdk::{contractevent, Address, BytesN, String};

/// Emitted by `create_route`. Topics: ("route_created", route_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteCreated {
    #[topic]
    pub route_id: String,
    pub beneficiary: Address,
    pub successor: Option<Address>,
    pub contribution_bps: u32,
    pub huella_cost: i128,
}

/// Emitted by `update_route`. Topics: ("route_updated", route_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteUpdated {
    #[topic]
    pub route_id: String,
    pub contribution_bps: u32,
    pub huella_cost: i128,
    pub active: bool,
}

/// Emitted by `set_beneficiary`. Topics: ("beneficiary_set", route_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BeneficiarySet {
    #[topic]
    pub route_id: String,
    pub beneficiary: Address,
    pub successor: Option<Address>,
}

/// Emitted by `activate_successor`. Topics: ("successor_activated", route_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SuccessorActivated {
    #[topic]
    pub route_id: String,
    pub beneficiary: Address,
}

/// Emitted by `add_merchant`. Topics: ("merchant_added", route_id, merchant).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantAdded {
    #[topic]
    pub route_id: String,
    #[topic]
    pub merchant: Address,
}

/// Emitted by `remove_merchant`. Topics: ("merchant_removed", route_id, merchant).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantRemoved {
    #[topic]
    pub route_id: String,
    #[topic]
    pub merchant: Address,
}

/// Emitted by `set_platform`. Topics: ("platform_set").
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlatformSet {
    pub platform: Address,
    pub platform_bps: u32,
}

/// Emitted by `set_max_paid`. Topics: ("max_paid_set").
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaxPaidSet {
    pub max_paid: i128,
}

/// Emitted by `propose_admin`. Topics: ("admin_proposed").
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminProposed {
    pub admin: Address,
}

/// Emitted by `accept_admin` with the new admin. Topics: ("admin_set").
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminSet {
    pub admin: Address,
}

/// Emitted by `redeem`. Topics: ("redeem", route_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Redeem {
    #[topic]
    pub route_id: String,
    pub visitor: Address,
    pub merchant: Address,
    pub paid: i128,
    pub contribution: i128,
    pub fee: i128,
    pub beneficiary: Address,
    pub reference: BytesN<8>,
}
