#![no_std]

mod events;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, BytesN,
    ContractExecutable, Env, MuxedAddress, String,
};

/// Hard cap on the platform fee, in basis points (PRD §2, D1).
const MAX_PLATFORM_BPS: u32 = 500;
/// Hard cap on a route's contribution, in basis points (PRD §2, D2).
const MAX_CONTRIBUTION_BPS: u32 = 2_000;
/// Basis-point denominator: 10_000 bps = 100 %.
const BPS_DENOMINATOR: i128 = 10_000;

/// Target TTL for instance storage and persistent entries (routes, merchants):
/// ~30 days at ~5 s per ledger (30 * 24 * 60 * 60 / 5 = 518_400). Every `redeem`
/// and every admin function extends the touched entries to this value so that
/// nothing is archived during the pilot (PRD §3.6).
const ENTRY_TTL_LEDGERS: u32 = 518_400;

/// TTL for used redemption references in temporary storage: ~30 days at ~5 s
/// per ledger (same ledger math as `ENTRY_TTL_LEDGERS`). A (merchant,
/// reference) pair stays deduplicated for about a month (PRD §3.6).
const REF_TTL_LEDGERS: u32 = 518_400;

/// Contract errors. Discriminants are stable: the backend maps these exact
/// numbers, so they must never change (PRD §3.5).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotAuthorized = 2,
    RouteExists = 3,
    RouteNotFound = 4,
    RouteInactive = 5,
    MerchantNotAllowed = 6,
    InvalidAmount = 7,
    InvalidBps = 8,
    DuplicateRef = 9,
    NoSuccessor = 10,
    NoPendingAdmin = 11,
}

/// A memory route: who receives the contribution and how much HUELLA a
/// redemption burns (PRD §3.2).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    /// Receives the contribution (e.g. the veterans' center account).
    pub beneficiary: Address,
    /// Receives the contribution if the beneficiary stops existing.
    pub successor: Option<Address>,
    /// 0..=2000 (500 = 5 %).
    pub contribution_bps: u32,
    /// HUELLA burned per redemption, in stroops (30 HUELLA = 300_000_000).
    pub huella_cost: i128,
    pub active: bool,
}

/// Aggregate view of the contract configuration returned by `get_config`.
/// Instance storage keeps the individual `DataKey` entries (PRD §3.2); this
/// struct only exists as a read return type.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    /// Address of the USDC Stellar Asset Contract.
    pub usdc: Address,
    /// Address of the HUELLA Stellar Asset Contract.
    pub huella: Address,
    /// Address that collects the platform fee.
    pub platform: Address,
    /// 0..=500.
    pub platform_bps: u32,
    /// Cap on `paid` per redemption, in USDC stroops.
    pub max_paid: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,                     // instance
    PendingAdmin,              // instance: Address proposed by propose_admin
    Usdc,                      // instance: Address of the USDC SAC
    Huella,                    // instance: Address of the HUELLA SAC
    Platform,                  // instance: Address that collects the fee
    PlatformBps,               // instance: u32, 0..=500
    MaxPaid,                   // instance: i128
    Route(String),             // persistent
    Merchant(String, Address), // persistent: merchant allowed on a route
    Ref(Address, BytesN<8>),   // temporary: redemption ref already used by that merchant
}

#[contract]
pub struct EmpremtaRoutes;

#[contractimpl]
impl EmpremtaRoutes {
    /// Stores the contract configuration. Validates the caps (PRD §3.3).
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        huella: Address,
        platform: Address,
        platform_bps: u32,
        max_paid: i128,
    ) -> Result<(), Error> {
        let instance = env.storage().instance();
        if instance.has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        Self::check_platform_bps(platform_bps)?;
        if max_paid <= 0 {
            return Err(Error::InvalidAmount);
        }
        instance.set(&DataKey::Admin, &admin);
        instance.set(&DataKey::Usdc, &usdc);
        instance.set(&DataKey::Huella, &huella);
        instance.set(&DataKey::Platform, &platform);
        instance.set(&DataKey::PlatformBps, &platform_bps);
        instance.set(&DataKey::MaxPaid, &max_paid);
        Ok(())
    }

    /// Admin: creates a route. Fails if the id already exists (PRD §3.3).
    pub fn create_route(
        env: Env,
        id: String,
        beneficiary: Address,
        successor: Option<Address>,
        contribution_bps: u32,
        huella_cost: i128,
    ) -> Result<(), Error> {
        Self::require_admin(&env);
        Self::check_contribution_bps(contribution_bps)?;
        if huella_cost <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Route(id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::RouteExists);
        }
        Self::save_route(
            &env,
            &key,
            &Route {
                beneficiary: beneficiary.clone(),
                successor: successor.clone(),
                contribution_bps,
                huella_cost,
                active: true,
            },
        );
        env.events().publish_event(&events::RouteCreated {
            route_id: id,
            beneficiary,
            successor,
            contribution_bps,
            huella_cost,
        });
        Ok(())
    }

    /// Admin: changes a route's parameters (PRD §3.3).
    pub fn update_route(
        env: Env,
        id: String,
        contribution_bps: u32,
        huella_cost: i128,
        active: bool,
    ) -> Result<(), Error> {
        Self::require_admin(&env);
        Self::check_contribution_bps(contribution_bps)?;
        if huella_cost <= 0 {
            return Err(Error::InvalidAmount);
        }
        let (key, mut route) = Self::load_route(&env, &id)?;
        route.contribution_bps = contribution_bps;
        route.huella_cost = huella_cost;
        route.active = active;
        Self::save_route(&env, &key, &route);
        env.events().publish_event(&events::RouteUpdated {
            route_id: id,
            contribution_bps,
            huella_cost,
            active,
        });
        Ok(())
    }

    /// Admin: changes a route's beneficiary and successor (PRD §3.3).
    pub fn set_beneficiary(
        env: Env,
        id: String,
        beneficiary: Address,
        successor: Option<Address>,
    ) -> Result<(), Error> {
        Self::require_admin(&env);
        let (key, mut route) = Self::load_route(&env, &id)?;
        route.beneficiary = beneficiary.clone();
        route.successor = successor.clone();
        Self::save_route(&env, &key, &route);
        env.events().publish_event(&events::BeneficiarySet {
            route_id: id,
            beneficiary,
            successor,
        });
        Ok(())
    }

    /// Admin: promotes the successor to beneficiary and clears it (PRD §3.3).
    pub fn activate_successor(env: Env, id: String) -> Result<(), Error> {
        Self::require_admin(&env);
        let (key, mut route) = Self::load_route(&env, &id)?;
        let successor = route.successor.clone().ok_or(Error::NoSuccessor)?;
        route.beneficiary = successor.clone();
        route.successor = None;
        Self::save_route(&env, &key, &route);
        env.events().publish_event(&events::SuccessorActivated {
            route_id: id,
            beneficiary: successor,
        });
        Ok(())
    }

    /// Admin: enables a merchant on a route (PRD §3.3).
    pub fn add_merchant(env: Env, id: String, merchant: Address) -> Result<(), Error> {
        Self::require_admin(&env);
        let route_key = DataKey::Route(id.clone());
        if !env.storage().persistent().has(&route_key) {
            return Err(Error::RouteNotFound);
        }
        let key = DataKey::Merchant(id.clone(), merchant.clone());
        env.storage().persistent().set(&key, &true);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
        env.events().publish_event(&events::MerchantAdded {
            route_id: id,
            merchant,
        });
        Ok(())
    }

    /// Admin: disables a merchant on a route (PRD §3.3).
    pub fn remove_merchant(env: Env, id: String, merchant: Address) -> Result<(), Error> {
        Self::require_admin(&env);
        let route_key = DataKey::Route(id.clone());
        if !env.storage().persistent().has(&route_key) {
            return Err(Error::RouteNotFound);
        }
        env.storage()
            .persistent()
            .remove(&DataKey::Merchant(id.clone(), merchant.clone()));
        env.events().publish_event(&events::MerchantRemoved {
            route_id: id,
            merchant,
        });
        Ok(())
    }

    /// Admin: changes the platform account and fee (cap 500 bps) (PRD §3.3).
    pub fn set_platform(env: Env, platform: Address, platform_bps: u32) -> Result<(), Error> {
        Self::require_admin(&env);
        Self::check_platform_bps(platform_bps)?;
        env.storage().instance().set(&DataKey::Platform, &platform);
        env.storage()
            .instance()
            .set(&DataKey::PlatformBps, &platform_bps);
        env.events().publish_event(&events::PlatformSet {
            platform,
            platform_bps,
        });
        Ok(())
    }

    /// Admin: changes the per-redemption cap on `paid` (PRD §3.3).
    pub fn set_max_paid(env: Env, max_paid: i128) -> Result<(), Error> {
        Self::require_admin(&env);
        if max_paid <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::MaxPaid, &max_paid);
        env.events().publish_event(&events::MaxPaidSet { max_paid });
        Ok(())
    }

    /// Admin: proposes a new admin (e.g. the partners' multisig). The transfer
    /// only takes effect when the proposed address calls `accept_admin`, so a
    /// typo or an unsignable address can never lock the contract. Proposing
    /// again overwrites the pending proposal (PRD §3.3).
    pub fn propose_admin(env: Env, new_admin: Address) {
        Self::require_admin(&env);
        env.storage()
            .instance()
            .set(&DataKey::PendingAdmin, &new_admin);
        env.events()
            .publish_event(&events::AdminProposed { admin: new_admin });
    }

    /// Pending admin: completes the two-step transfer started by
    /// `propose_admin`. Requires the pending admin's authorization; fails with
    /// `NoPendingAdmin` if there is no proposal (PRD §3.3).
    pub fn accept_admin(env: Env) -> Result<(), Error> {
        let instance = env.storage().instance();
        let pending: Address = instance
            .get(&DataKey::PendingAdmin)
            .ok_or(Error::NoPendingAdmin)?;
        pending.require_auth();
        instance.set(&DataKey::Admin, &pending);
        instance.remove(&DataKey::PendingAdmin);
        instance.extend_ttl(ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
        env.events()
            .publish_event(&events::AdminSet { admin: pending });
        Ok(())
    }

    /// Redemption. Burns `huella_cost` HUELLA from the visitor and splits the
    /// merchant's `paid` (USDC stroops) between the route beneficiary and the
    /// platform. Returns `(contribution, fee)`. Atomic: any failure reverts
    /// every balance change (PRD §3.4).
    pub fn redeem(
        env: Env,
        id: String,
        visitor: Address,
        merchant: Address,
        paid: i128,
        reference: BytesN<8>,
    ) -> Result<(i128, i128), Error> {
        // 1. Load the route.
        let (route_key, route) = Self::load_route(&env, &id)?;
        if !route.active {
            return Err(Error::RouteInactive);
        }
        // 2. The merchant must be enabled on this route.
        let merchant_key = DataKey::Merchant(id.clone(), merchant.clone());
        if !env.storage().persistent().has(&merchant_key) {
            return Err(Error::MerchantNotAllowed);
        }
        // 3. `paid` must be positive and within the cap.
        let instance = env.storage().instance();
        let max_paid: i128 = instance.get(&DataKey::MaxPaid).unwrap();
        if paid <= 0 || paid > max_paid {
            return Err(Error::InvalidAmount);
        }
        // 4. A (merchant, reference) pair can only be redeemed once.
        let ref_key = DataKey::Ref(merchant.clone(), reference.clone());
        let temporary = env.storage().temporary();
        if temporary.has(&ref_key) {
            return Err(Error::DuplicateRef);
        }
        temporary.set(&ref_key, &true);
        temporary.extend_ttl(&ref_key, REF_TTL_LEDGERS, REF_TTL_LEDGERS);
        // 5. Both parties authorize: the visitor burns HUELLA, the merchant
        //    pays the USDC contribution and fee.
        visitor.require_auth();
        merchant.require_auth();
        // 6. Integer math, rounding down on non-negative values.
        let platform_bps: u32 = instance.get(&DataKey::PlatformBps).unwrap();
        let contribution = paid * i128::from(route.contribution_bps) / BPS_DENOMINATOR;
        let fee = paid * i128::from(platform_bps) / BPS_DENOMINATOR;
        // 7. Burn HUELLA via its SAC (a revoked trustline fails here and
        //    reverts everything).
        let huella: Address = instance.get(&DataKey::Huella).unwrap();
        token::TokenClient::new(&env, &huella).burn(&visitor, &route.huella_cost);
        // 8/9. Pay the contribution to the beneficiary and the fee to the
        //      platform from the merchant's USDC.
        let usdc: Address = instance.get(&DataKey::Usdc).unwrap();
        let usdc_client = token::TokenClient::new(&env, &usdc);
        if contribution > 0 {
            usdc_client.transfer(
                &merchant,
                MuxedAddress::from(&route.beneficiary),
                &contribution,
            );
        }
        if fee > 0 {
            let platform: Address = instance.get(&DataKey::Platform).unwrap();
            usdc_client.transfer(&merchant, MuxedAddress::from(&platform), &fee);
        }
        // 10. Public event for the transparency indexer.
        env.events().publish_event(&events::Redeem {
            route_id: id,
            visitor,
            merchant,
            paid,
            contribution,
            fee,
            beneficiary: route.beneficiary,
            reference,
        });
        // Keep the touched entries alive (PRD §3.6).
        instance.extend_ttl(ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
        let persistent = env.storage().persistent();
        persistent.extend_ttl(&route_key, ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
        persistent.extend_ttl(&merchant_key, ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
        // 11.
        Ok((contribution, fee))
    }

    /// Read: the route, or `None` if the id does not exist (PRD §3.3).
    pub fn get_route(env: Env, id: String) -> Option<Route> {
        env.storage().persistent().get(&DataKey::Route(id))
    }

    /// Read: the contract configuration (PRD §3.3).
    pub fn get_config(env: Env) -> Config {
        let instance = env.storage().instance();
        Config {
            admin: instance.get(&DataKey::Admin).unwrap(),
            usdc: instance.get(&DataKey::Usdc).unwrap(),
            huella: instance.get(&DataKey::Huella).unwrap(),
            platform: instance.get(&DataKey::Platform).unwrap(),
            platform_bps: instance.get(&DataKey::PlatformBps).unwrap(),
            max_paid: instance.get(&DataKey::MaxPaid).unwrap(),
        }
    }

    /// Read: whether the merchant is enabled on the route (PRD §3.3).
    /// Read: the address proposed by `propose_admin` and not yet accepted.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PendingAdmin)
    }

    pub fn is_merchant(env: Env, id: String, merchant: Address) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Merchant(id, merchant))
    }

    /// Admin: upgrades the contract code in place (PRD §3.3).
    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        Self::require_admin(&env);
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }
}

impl EmpremtaRoutes {
    fn check_platform_bps(platform_bps: u32) -> Result<(), Error> {
        if platform_bps > MAX_PLATFORM_BPS {
            return Err(Error::InvalidBps);
        }
        Ok(())
    }

    fn check_contribution_bps(contribution_bps: u32) -> Result<(), Error> {
        if contribution_bps > MAX_CONTRIBUTION_BPS {
            return Err(Error::InvalidBps);
        }
        Ok(())
    }

    /// Requires the stored admin's authorization and keeps the contract
    /// instance alive. Called at the top of every admin function (PRD §3.3,
    /// §3.6).
    fn require_admin(env: &Env) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| panic_with_error!(env, Error::NotAuthorized));
        admin.require_auth();
        env.storage()
            .instance()
            .extend_ttl(ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
    }

    fn load_route(env: &Env, id: &String) -> Result<(DataKey, Route), Error> {
        let key = DataKey::Route(id.clone());
        let route = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RouteNotFound)?;
        Ok((key, route))
    }

    /// Writes the route and extends its TTL so admin activity keeps it alive
    /// (PRD §3.6).
    fn save_route(env: &Env, key: &DataKey, route: &Route) {
        let persistent = env.storage().persistent();
        persistent.set(key, route);
        persistent.extend_ttl(key, ENTRY_TTL_LEDGERS, ENTRY_TTL_LEDGERS);
    }
}
