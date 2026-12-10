#![cfg(test)]

extern crate std;

use soroban_sdk::{
    symbol_short,
    testutils::{
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, IssuerFlags, MockAuth,
        MockAuthInvoke, StellarAssetContract,
    },
    token::StellarAssetClient,
    Address, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec as SdkVec,
};

use crate::{EmpremtaRoutes, EmpremtaRoutesClient, Error};

const PLATFORM_BPS: u32 = 200; // 2 % (PRD §2, D1)
const CONTRIBUTION_BPS: u32 = 500; // 5 % (PRD §2, D2)
const MAX_PAID: i128 = 400_000_000; // 40 USDC (PRD §2, D5)
const HUELLA_COST: i128 = 300_000_000; // 30 HUELLA (PRD §2, D7)
const PAID: i128 = 10_000_000; // 1 USDC

struct Ctx {
    contract_id: Address,
    admin: Address,
    platform: Address,
    beneficiary: Address,
    successor: Address,
    visitor: Address,
    merchant: Address,
    huella: Address,
    usdc: Address,
    huella_sac: StellarAssetContract,
}

fn route_id(env: &Env) -> String {
    String::from_str(env, "malvinas-mza")
}

fn reference(env: &Env, byte: u8) -> BytesN<8> {
    BytesN::from_array(env, &[byte; 8])
}

fn setup(env: &Env) -> (EmpremtaRoutesClient<'_>, Ctx) {
    env.mock_all_auths();

    let admin = Address::generate(env);
    let platform = Address::generate(env);
    let beneficiary = Address::generate(env);
    let successor = Address::generate(env);
    let visitor = Address::generate(env);
    let merchant = Address::generate(env);

    let huella_sac = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_sac = env.register_stellar_asset_contract_v2(admin.clone());
    let huella = huella_sac.address();
    let usdc = usdc_sac.address();

    let contract_id = env.register(
        EmpremtaRoutes,
        (&admin, &usdc, &huella, &platform, &PLATFORM_BPS, &MAX_PAID),
    );
    let client = EmpremtaRoutesClient::new(env, &contract_id);

    // Fund the actors: the visitor holds HUELLA, the merchant holds USDC.
    StellarAssetClient::new(env, &huella).mint(&visitor, &(HUELLA_COST * 10));
    StellarAssetClient::new(env, &usdc).mint(&merchant, &(MAX_PAID * 10));

    let id = route_id(env);
    client.create_route(
        &id,
        &beneficiary,
        &Some(successor.clone()),
        &CONTRIBUTION_BPS,
        &HUELLA_COST,
    );
    client.add_merchant(&id, &merchant);

    (
        client,
        Ctx {
            contract_id,
            admin,
            platform,
            beneficiary,
            successor,
            visitor,
            merchant,
            huella,
            usdc,
            huella_sac,
        },
    )
}

fn huella<'a>(env: &'a Env, ctx: &'a Ctx) -> StellarAssetClient<'a> {
    StellarAssetClient::new(env, &ctx.huella)
}

fn usdc<'a>(env: &'a Env, ctx: &'a Ctx) -> StellarAssetClient<'a> {
    StellarAssetClient::new(env, &ctx.usdc)
}

#[derive(Debug, PartialEq)]
struct Balances {
    visitor_huella: i128,
    merchant_usdc: i128,
    beneficiary_usdc: i128,
    platform_usdc: i128,
}

impl Balances {
    fn take(env: &Env, ctx: &Ctx) -> Self {
        Balances {
            visitor_huella: huella(env, ctx).balance(&ctx.visitor),
            merchant_usdc: usdc(env, ctx).balance(&ctx.merchant),
            beneficiary_usdc: usdc(env, ctx).balance(&ctx.beneficiary),
            platform_usdc: usdc(env, ctx).balance(&ctx.platform),
        }
    }

    fn assert_unchanged(&self, env: &Env, ctx: &Ctx) {
        assert_eq!(self, &Balances::take(env, ctx));
    }
}

// §3.7: the constructor stores the config.
#[test]
fn constructor_stores_config() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let config = client.get_config();
    assert_eq!(config.admin, ctx.admin);
    assert_eq!(config.usdc, ctx.usdc);
    assert_eq!(config.huella, ctx.huella);
    assert_eq!(config.platform, ctx.platform);
    assert_eq!(config.platform_bps, PLATFORM_BPS);
    assert_eq!(config.max_paid, MAX_PAID);
}

// §3.7: the constructor rejects platform_bps > 500.
#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn constructor_rejects_platform_bps_over_cap() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    env.register(
        EmpremtaRoutes,
        (
            &admin,
            &sac.address(),
            &sac.address(),
            &admin,
            &501_u32,
            &MAX_PAID,
        ),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn constructor_rejects_non_positive_max_paid() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    env.register(
        EmpremtaRoutes,
        (
            &admin,
            &sac.address(),
            &sac.address(),
            &admin,
            &PLATFORM_BPS,
            &0_i128,
        ),
    );
}

// §3.7: create_route requires the admin's authorization; a different signer
// cannot satisfy it.
#[test]
fn create_route_requires_admin_auth() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let intruder = Address::generate(&env);
    let new_id = String::from_str(&env, "ruta-2");
    let args: SdkVec<Val> = (
        new_id.clone(),
        ctx.beneficiary.clone(),
        Option::<Address>::None,
        CONTRIBUTION_BPS,
        HUELLA_COST,
    )
        .into_val(&env);

    // Only the intruder's auth is mocked: the admin's signature is missing.
    let result = client
        .mock_auths(&[MockAuth {
            address: &intruder,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "create_route",
                args: args.clone(),
                sub_invokes: &[],
            },
        }])
        .try_create_route(
            &new_id,
            &ctx.beneficiary,
            &None,
            &CONTRIBUTION_BPS,
            &HUELLA_COST,
        );
    assert!(result.is_err());
    assert_eq!(client.get_route(&new_id), None);

    // With the admin's auth the same call succeeds.
    let result = client
        .mock_auths(&[MockAuth {
            address: &ctx.admin,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "create_route",
                args,
                sub_invokes: &[],
            },
        }])
        .try_create_route(
            &new_id,
            &ctx.beneficiary,
            &None,
            &CONTRIBUTION_BPS,
            &HUELLA_COST,
        );
    assert_eq!(result, Ok(Ok(())));
}

// §3.7: create_route rejects contribution_bps > 2000, non-positive
// huella_cost and a repeated id.
#[test]
fn create_route_validates_params() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let new_id = String::from_str(&env, "ruta-2");

    assert_eq!(
        client.try_create_route(&new_id, &ctx.beneficiary, &None, &2_001, &HUELLA_COST,),
        Err(Ok(Error::InvalidBps))
    );
    assert_eq!(
        client.try_create_route(&new_id, &ctx.beneficiary, &None, &CONTRIBUTION_BPS, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_create_route(
            &route_id(&env),
            &ctx.beneficiary,
            &None,
            &CONTRIBUTION_BPS,
            &HUELLA_COST,
        ),
        Err(Ok(Error::RouteExists))
    );

    client.create_route(
        &new_id,
        &ctx.beneficiary,
        &None,
        &CONTRIBUTION_BPS,
        &HUELLA_COST,
    );
    let route = client.get_route(&new_id).unwrap();
    assert_eq!(route.beneficiary, ctx.beneficiary);
    assert_eq!(route.successor, None);
    assert_eq!(route.contribution_bps, CONTRIBUTION_BPS);
    assert_eq!(route.huella_cost, HUELLA_COST);
    assert!(route.active);
}

// §3.7: happy redeem burns exactly huella_cost, pays 5 % to the beneficiary
// and 2 % to the platform; the merchant loses exactly contribution + fee.
// Also asserts the visitor's and merchant's auth trees via env.auths().
#[test]
fn redeem_happy_path() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);
    let reference = reference(&env, 1);

    let before = Balances::take(&env, &ctx);
    let (contribution, fee) = client.redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &reference);
    // env.auths() reports only the last invocation, so it must be read before
    // the balance queries below.
    let auths = env.auths();

    let expected_contribution = PAID * i128::from(CONTRIBUTION_BPS) / 10_000;
    let expected_fee = PAID * i128::from(PLATFORM_BPS) / 10_000;
    assert_eq!(contribution, expected_contribution);
    assert_eq!(fee, expected_fee);

    let after = Balances::take(&env, &ctx);
    assert_eq!(after.visitor_huella, before.visitor_huella - HUELLA_COST);
    assert_eq!(
        after.merchant_usdc,
        before.merchant_usdc - (contribution + fee)
    );
    assert_eq!(
        after.beneficiary_usdc,
        before.beneficiary_usdc + contribution
    );
    assert_eq!(after.platform_usdc, before.platform_usdc + fee);

    // Both parties authorized `redeem`; the visitor's auth covers the HUELLA
    // burn, the merchant's covers both USDC transfers.
    let redeem_args: SdkVec<Val> = (
        id.clone(),
        ctx.visitor.clone(),
        ctx.merchant.clone(),
        PAID,
        reference.clone(),
    )
        .into_val(&env);
    assert_eq!(auths.len(), 2);
    assert_eq!(
        auths[0],
        (
            ctx.visitor.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    ctx.contract_id.clone(),
                    symbol_short!("redeem"),
                    redeem_args.clone(),
                )),
                sub_invocations: std::vec![AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((
                        ctx.huella.clone(),
                        symbol_short!("burn"),
                        (ctx.visitor.clone(), HUELLA_COST).into_val(&env),
                    )),
                    sub_invocations: std::vec![],
                }],
            }
        )
    );
    assert_eq!(
        auths[1],
        (
            ctx.merchant.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    ctx.contract_id.clone(),
                    symbol_short!("redeem"),
                    redeem_args,
                )),
                sub_invocations: std::vec![
                    AuthorizedInvocation {
                        function: AuthorizedFunction::Contract((
                            ctx.usdc.clone(),
                            symbol_short!("transfer"),
                            (ctx.merchant.clone(), ctx.beneficiary.clone(), contribution)
                                .into_val(&env),
                        )),
                        sub_invocations: std::vec![],
                    },
                    AuthorizedInvocation {
                        function: AuthorizedFunction::Contract((
                            ctx.usdc.clone(),
                            symbol_short!("transfer"),
                            (ctx.merchant.clone(), ctx.platform.clone(), fee).into_val(&env),
                        )),
                        sub_invocations: std::vec![],
                    },
                ],
            }
        )
    );
}

// §3.7: the example from the PRD — paid = 64_285_714 stroops (≈ ARS 9.000 at
// ARS_PER_USDC = 1400) splits into contribution = 3_214_285 and
// fee = 1_285_714, rounding down.
#[test]
fn redeem_example_amounts() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let paid = 64_285_714_i128;
    let (contribution, fee) = client.redeem(
        &route_id(&env),
        &ctx.visitor,
        &ctx.merchant,
        &paid,
        &reference(&env, 2),
    );
    assert_eq!(contribution, 3_214_285);
    assert_eq!(fee, 1_285_714);
}

// §3.7: a route with contribution_bps = 0 pays nothing to the beneficiary but
// still burns HUELLA and charges the platform fee.
#[test]
fn redeem_zero_contribution_route() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let id = String::from_str(&env, "ruta-2");
    client.create_route(&id, &ctx.beneficiary, &None, &0, &HUELLA_COST);
    client.add_merchant(&id, &ctx.merchant);

    let before = Balances::take(&env, &ctx);
    let (contribution, fee) =
        client.redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &reference(&env, 3));

    assert_eq!(contribution, 0);
    assert_eq!(fee, PAID * i128::from(PLATFORM_BPS) / 10_000);

    let after = Balances::take(&env, &ctx);
    assert_eq!(after.visitor_huella, before.visitor_huella - HUELLA_COST);
    assert_eq!(after.merchant_usdc, before.merchant_usdc - fee);
    assert_eq!(after.beneficiary_usdc, before.beneficiary_usdc);
    assert_eq!(after.platform_usdc, before.platform_usdc + fee);
}

// §3.7: with platform_bps = 0 nothing is transferred to the platform.
#[test]
fn redeem_zero_platform_bps() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    client.set_platform(&ctx.platform, &0);

    let before = Balances::take(&env, &ctx);
    let (contribution, fee) = client.redeem(
        &route_id(&env),
        &ctx.visitor,
        &ctx.merchant,
        &PAID,
        &reference(&env, 4),
    );

    assert_eq!(contribution, PAID * i128::from(CONTRIBUTION_BPS) / 10_000);
    assert_eq!(fee, 0);

    let after = Balances::take(&env, &ctx);
    assert_eq!(after.visitor_huella, before.visitor_huella - HUELLA_COST);
    assert_eq!(after.merchant_usdc, before.merchant_usdc - contribution);
    assert_eq!(
        after.beneficiary_usdc,
        before.beneficiary_usdc + contribution
    );
    assert_eq!(after.platform_usdc, before.platform_usdc);
}

// §3.7 rejections, part 1: route and merchant checks, amount checks and the
// duplicate reference. Each must fail with the exact contract error and leave
// every balance untouched.
#[test]
fn redeem_rejections() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);

    // Merchant not enabled on the route.
    let intruder = Address::generate(&env);
    let before = Balances::take(&env, &ctx);
    assert_eq!(
        client.try_redeem(&id, &ctx.visitor, &intruder, &PAID, &reference(&env, 10)),
        Err(Ok(Error::MerchantNotAllowed))
    );
    before.assert_unchanged(&env, &ctx);

    // Unknown route id.
    assert_eq!(
        client.try_redeem(
            &String::from_str(&env, "no-route"),
            &ctx.visitor,
            &ctx.merchant,
            &PAID,
            &reference(&env, 11),
        ),
        Err(Ok(Error::RouteNotFound))
    );
    before.assert_unchanged(&env, &ctx);

    // Inactive route.
    client.update_route(&id, &CONTRIBUTION_BPS, &HUELLA_COST, &false);
    assert_eq!(
        client.try_redeem(
            &id,
            &ctx.visitor,
            &ctx.merchant,
            &PAID,
            &reference(&env, 12)
        ),
        Err(Ok(Error::RouteInactive))
    );
    before.assert_unchanged(&env, &ctx);
    client.update_route(&id, &CONTRIBUTION_BPS, &HUELLA_COST, &true);

    // paid = 0 and paid > max_paid.
    assert_eq!(
        client.try_redeem(&id, &ctx.visitor, &ctx.merchant, &0, &reference(&env, 13)),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_redeem(
            &id,
            &ctx.visitor,
            &ctx.merchant,
            &(MAX_PAID + 1),
            &reference(&env, 14),
        ),
        Err(Ok(Error::InvalidAmount))
    );
    before.assert_unchanged(&env, &ctx);

    // Duplicate reference: the first redeem succeeds, the second with the same
    // (merchant, reference) is rejected and reverts nothing else.
    let dup = reference(&env, 15);
    client.redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &dup);
    let after_first = Balances::take(&env, &ctx);
    assert_eq!(
        client.try_redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &dup),
        Err(Ok(Error::DuplicateRef))
    );
    after_first.assert_unchanged(&env, &ctx);

    // The same reference is scoped per merchant: another enabled merchant can
    // still use it.
    let other = Address::generate(&env);
    StellarAssetClient::new(&env, &ctx.usdc).mint(&other, &MAX_PAID);
    client.add_merchant(&id, &other);
    assert!(client.is_merchant(&id, &other));
    let (contribution, fee) = client.redeem(&id, &ctx.visitor, &other, &PAID, &dup);
    assert_eq!(contribution, PAID * i128::from(CONTRIBUTION_BPS) / 10_000);
    assert_eq!(fee, PAID * i128::from(PLATFORM_BPS) / 10_000);
}

// §3.7 rejections, part 2: the visitor without enough HUELLA and the merchant
// without enough USDC fail inside the SACs (not contract errors) and revert.
#[test]
fn redeem_insufficient_balances() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);

    // Visitor with almost no HUELLA.
    let broke_visitor = Address::generate(&env);
    StellarAssetClient::new(&env, &ctx.huella).mint(&broke_visitor, &(HUELLA_COST - 1));
    let before = Balances::take(&env, &ctx);
    assert!(client
        .try_redeem(
            &id,
            &broke_visitor,
            &ctx.merchant,
            &PAID,
            &reference(&env, 20)
        )
        .is_err());
    before.assert_unchanged(&env, &ctx);
    assert_eq!(huella(&env, &ctx).balance(&broke_visitor), HUELLA_COST - 1);

    // Merchant with almost no USDC.
    let broke_merchant = Address::generate(&env);
    StellarAssetClient::new(&env, &ctx.usdc).mint(&broke_merchant, &1);
    client.add_merchant(&id, &broke_merchant);
    let before = Balances::take(&env, &ctx);
    assert!(client
        .try_redeem(
            &id,
            &ctx.visitor,
            &broke_merchant,
            &PAID,
            &reference(&env, 21)
        )
        .is_err());
    before.assert_unchanged(&env, &ctx);
    assert_eq!(usdc(&env, &ctx).balance(&broke_merchant), 1);
}

// §3.7 + PRD §1: a visitor whose HUELLA trustline was deauthorized cannot
// burn; the SAC fails and everything reverts.
#[test]
fn redeem_revoked_visitor_fails() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    // Match the real asset flags: AUTH_REQUIRED | AUTH_REVOCABLE.
    ctx.huella_sac.issuer().set_flag(IssuerFlags::RequiredFlag);
    ctx.huella_sac.issuer().set_flag(IssuerFlags::RevocableFlag);

    huella(&env, &ctx).set_authorized(&ctx.visitor, &false);
    assert!(!huella(&env, &ctx).authorized(&ctx.visitor));

    let before = Balances::take(&env, &ctx);
    assert!(client
        .try_redeem(
            &route_id(&env),
            &ctx.visitor,
            &ctx.merchant,
            &PAID,
            &reference(&env, 22),
        )
        .is_err());
    before.assert_unchanged(&env, &ctx);
}

// §3.7: without the visitor's signature the redeem fails, even though the
// merchant authorizes its USDC transfers correctly.
#[test]
fn redeem_without_visitor_signature_fails() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);
    let reference = reference(&env, 30);

    let contribution = PAID * i128::from(CONTRIBUTION_BPS) / 10_000;
    let fee = PAID * i128::from(PLATFORM_BPS) / 10_000;

    let redeem_args: SdkVec<Val> = (
        id.clone(),
        ctx.visitor.clone(),
        ctx.merchant.clone(),
        PAID,
        reference.clone(),
    )
        .into_val(&env);

    // The merchant authorizes redeem with both USDC transfers as
    // sub-invocations; the visitor's auth is absent.
    let before = Balances::take(&env, &ctx);
    let result = client
        .mock_auths(&[MockAuth {
            address: &ctx.merchant,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "redeem",
                args: redeem_args,
                sub_invokes: &[
                    MockAuthInvoke {
                        contract: &ctx.usdc,
                        fn_name: "transfer",
                        args: (ctx.merchant.clone(), ctx.beneficiary.clone(), contribution)
                            .into_val(&env),
                        sub_invokes: &[],
                    },
                    MockAuthInvoke {
                        contract: &ctx.usdc,
                        fn_name: "transfer",
                        args: (ctx.merchant.clone(), ctx.platform.clone(), fee).into_val(&env),
                        sub_invokes: &[],
                    },
                ],
            },
        }])
        .try_redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &reference);
    assert!(result.is_err());
    before.assert_unchanged(&env, &ctx);
}

// §3.7: without the merchant's signature the redeem fails, even though the
// visitor authorizes the HUELLA burn correctly.
#[test]
fn redeem_without_merchant_signature_fails() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);
    let reference = reference(&env, 31);

    let redeem_args: SdkVec<Val> = (
        id.clone(),
        ctx.visitor.clone(),
        ctx.merchant.clone(),
        PAID,
        reference.clone(),
    )
        .into_val(&env);

    // The visitor authorizes redeem with the HUELLA burn as a sub-invocation;
    // the merchant's auth is absent.
    let before = Balances::take(&env, &ctx);
    let result = client
        .mock_auths(&[MockAuth {
            address: &ctx.visitor,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "redeem",
                args: redeem_args,
                sub_invokes: &[MockAuthInvoke {
                    contract: &ctx.huella,
                    fn_name: "burn",
                    args: (ctx.visitor.clone(), HUELLA_COST).into_val(&env),
                    sub_invokes: &[],
                }],
            },
        }])
        .try_redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &reference);
    assert!(result.is_err());
    before.assert_unchanged(&env, &ctx);
}

// §3.7: set_beneficiary + activate_successor move the contribution to the
// successor; activating without a successor returns NoSuccessor.
#[test]
fn beneficiary_and_successor_flow() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);

    // Removing the successor makes activate_successor fail.
    client.set_beneficiary(&id, &ctx.beneficiary, &None);
    assert_eq!(
        client.try_activate_successor(&id),
        Err(Ok(Error::NoSuccessor))
    );

    // Point the successor elsewhere and activate it.
    client.set_beneficiary(&id, &ctx.beneficiary, &Some(ctx.successor.clone()));
    client.activate_successor(&id);
    let route = client.get_route(&id).unwrap();
    assert_eq!(route.beneficiary, ctx.successor);
    assert_eq!(route.successor, None);

    // The next redeem pays the successor.
    let (contribution, fee) = client.redeem(
        &id,
        &ctx.visitor,
        &ctx.merchant,
        &PAID,
        &reference(&env, 40),
    );
    assert_eq!(usdc(&env, &ctx).balance(&ctx.successor), contribution);
    assert_eq!(usdc(&env, &ctx).balance(&ctx.beneficiary), 0);
    assert_eq!(usdc(&env, &ctx).balance(&ctx.platform), fee);
}

// §3.7: redeem emits the expected topics and data map.
#[test]
fn redeem_emits_event() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);
    let reference = reference(&env, 50);

    let (contribution, fee) = client.redeem(&id, &ctx.visitor, &ctx.merchant, &PAID, &reference);

    // The redeem invocation publishes exactly one event from our contract
    // (the SAC events belong to other contract ids).
    let events = env.events().all().filter_by_contract(&ctx.contract_id);
    assert_eq!(events.events().len(), 1);
    let soroban_sdk::xdr::ContractEventBody::V0(body) = &events.events()[0].body;

    // Topics: ("redeem", route_id).
    assert_eq!(body.topics.len(), 2);
    let topic_at = |i: usize| Val::try_from_val(&env, &body.topics[i]).unwrap();
    assert_eq!(
        Symbol::try_from_val(&env, &topic_at(0)).unwrap(),
        Symbol::new(&env, "redeem")
    );
    assert_eq!(String::try_from_val(&env, &topic_at(1)).unwrap(), id);

    // Data map: {visitor, merchant, paid, contribution, fee, beneficiary,
    // reference}.
    let data_val = Val::try_from_val(&env, &body.data).unwrap();
    let data = Map::<Symbol, Val>::try_from_val(&env, &data_val).unwrap();
    let get = |k: &str| data.get(Symbol::new(&env, k)).unwrap();
    assert_eq!(
        Address::try_from_val(&env, &get("visitor")).unwrap(),
        ctx.visitor
    );
    assert_eq!(
        Address::try_from_val(&env, &get("merchant")).unwrap(),
        ctx.merchant
    );
    assert_eq!(i128::try_from_val(&env, &get("paid")).unwrap(), PAID);
    assert_eq!(
        i128::try_from_val(&env, &get("contribution")).unwrap(),
        contribution
    );
    assert_eq!(i128::try_from_val(&env, &get("fee")).unwrap(), fee);
    assert_eq!(
        Address::try_from_val(&env, &get("beneficiary")).unwrap(),
        ctx.beneficiary
    );
    assert_eq!(
        BytesN::<8>::try_from_val(&env, &get("reference")).unwrap(),
        reference
    );
}

/// Calls `set_max_paid(500 USDC)` signed only by `signer`; `true` on success.
fn try_set_max_paid_as(
    env: &Env,
    client: &EmpremtaRoutesClient,
    ctx: &Ctx,
    signer: &Address,
) -> bool {
    let args: SdkVec<Val> = (500_000_000_i128,).into_val(env);
    client
        .mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "set_max_paid",
                args,
                sub_invokes: &[],
            },
        }])
        .try_set_max_paid(&500_000_000)
        == Ok(Ok(()))
}

/// Calls `accept_admin()` signed only by `signer`.
fn accept_admin_as(env: &Env, client: &EmpremtaRoutesClient, ctx: &Ctx, signer: &Address) -> bool {
    let args: SdkVec<Val> = SdkVec::new(env);
    client
        .mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "accept_admin",
                args,
                sub_invokes: &[],
            },
        }])
        .try_accept_admin()
        == Ok(Ok(()))
}

// Two-step admin transfer: propose + accept hands administration over; the old
// admin loses its rights and the new one gains them.
#[test]
fn propose_and_accept_admin_transfers_administration() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let new_admin = Address::generate(&env);
    assert_eq!(client.get_pending_admin(), None);

    client.propose_admin(&new_admin);
    // Proposing alone does not change the admin.
    assert_eq!(client.get_config().admin, ctx.admin);
    assert_eq!(client.get_pending_admin(), Some(new_admin.clone()));

    assert!(accept_admin_as(&env, &client, &ctx, &new_admin));
    assert_eq!(client.get_config().admin, new_admin);
    assert_eq!(client.get_pending_admin(), None);

    // The old admin's signature no longer satisfies the admin check.
    assert!(!try_set_max_paid_as(&env, &client, &ctx, &ctx.admin));
    assert_eq!(client.get_config().max_paid, MAX_PAID);

    // The new admin's does.
    assert!(try_set_max_paid_as(&env, &client, &ctx, &new_admin));
    assert_eq!(client.get_config().max_paid, 500_000_000);
}

// accept_admin without a pending proposal fails with NoPendingAdmin.
#[test]
fn accept_admin_without_pending_fails() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    assert_eq!(client.try_accept_admin(), Err(Ok(Error::NoPendingAdmin)));
    assert_eq!(client.get_config().admin, ctx.admin);
}

// accept_admin requires the pending admin's own authorization: neither the
// current admin nor a third party can complete the transfer.
#[test]
fn accept_admin_requires_pending_admin_auth() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let new_admin = Address::generate(&env);
    let intruder = Address::generate(&env);
    client.propose_admin(&new_admin);

    assert!(!accept_admin_as(&env, &client, &ctx, &ctx.admin));
    assert!(!accept_admin_as(&env, &client, &ctx, &intruder));
    assert_eq!(client.get_config().admin, ctx.admin);
    assert_eq!(client.get_pending_admin(), Some(new_admin.clone()));

    // No mocked auth at all also fails.
    env.set_auths(&[]);
    assert!(client.try_accept_admin().is_err());
    assert_eq!(client.get_config().admin, ctx.admin);
}

// Proposing again overwrites the pending admin; only the latest proposal can
// accept.
#[test]
fn propose_admin_overwrites_pending() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let first = Address::generate(&env);
    let second = Address::generate(&env);
    client.propose_admin(&first);
    client.propose_admin(&second);
    assert_eq!(client.get_pending_admin(), Some(second.clone()));

    assert!(!accept_admin_as(&env, &client, &ctx, &first));
    assert_eq!(client.get_config().admin, ctx.admin);

    assert!(accept_admin_as(&env, &client, &ctx, &second));
    assert_eq!(client.get_config().admin, second);
}

// Only the current admin can propose a new admin.
#[test]
fn propose_admin_requires_admin_auth() {
    let env = Env::default();
    let (client, ctx) = setup(&env);

    let intruder = Address::generate(&env);
    let args: SdkVec<Val> = (intruder.clone(),).into_val(&env);
    let result = client
        .mock_auths(&[MockAuth {
            address: &intruder,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract_id,
                fn_name: "propose_admin",
                args,
                sub_invokes: &[],
            },
        }])
        .try_propose_admin(&intruder);
    assert!(result.is_err());
    assert_eq!(client.get_pending_admin(), None);
}

// propose_admin emits ("admin_proposed") {admin}; accept_admin emits
// ("admin_set") {admin}.
#[test]
fn admin_transfer_emits_events() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let new_admin = Address::generate(&env);
    let expect = |v: Val| soroban_sdk::xdr::ScVal::try_from_val(&env, &v).unwrap();

    let check = |name: &str| {
        let events = env.events().all().filter_by_contract(&ctx.contract_id);
        let last = events.events().last().unwrap().clone();
        let soroban_sdk::xdr::ContractEventBody::V0(body) = &last.body;
        assert_eq!(body.topics.len(), 1);
        assert_eq!(
            body.topics[0],
            expect(Symbol::new(&env, name).into_val(&env))
        );
        let data: Map<Symbol, Val> =
            Map::try_from_val(&env, &Val::try_from_val(&env, &body.data).unwrap()).unwrap();
        let admin =
            Address::try_from_val(&env, &data.get(Symbol::new(&env, "admin")).unwrap()).unwrap();
        assert_eq!(admin, new_admin);
    };

    client.propose_admin(&new_admin);
    check("admin_proposed");
    client.accept_admin();
    check("admin_set");
}

// Supporting the other admin mutations: caps and events.
#[test]
fn admin_mutations_validate_and_emit_events() {
    let env = Env::default();
    let (client, ctx) = setup(&env);
    let id = route_id(&env);

    // set_platform rejects bps over the cap.
    assert_eq!(
        client.try_set_platform(&ctx.platform, &501),
        Err(Ok(Error::InvalidBps))
    );
    client.set_platform(&ctx.platform, &300);
    assert_eq!(client.get_config().platform_bps, 300);

    // set_max_paid rejects non-positive values.
    assert_eq!(client.try_set_max_paid(&0), Err(Ok(Error::InvalidAmount)));

    // update_route on a missing route and with invalid params.
    assert_eq!(
        client.try_update_route(&String::from_str(&env, "no-route"), &100, &1, &true),
        Err(Ok(Error::RouteNotFound))
    );
    assert_eq!(
        client.try_update_route(&id, &2_001, &HUELLA_COST, &true),
        Err(Ok(Error::InvalidBps))
    );
    assert_eq!(
        client.try_update_route(&id, &CONTRIBUTION_BPS, &0, &true),
        Err(Ok(Error::InvalidAmount))
    );
    client.update_route(&id, &600, &HUELLA_COST, &true);
    assert_eq!(client.get_route(&id).unwrap().contribution_bps, 600);

    // remove_merchant disables the merchant. env.events() only reports the
    // last invocation, so the event check comes before any other call.
    client.remove_merchant(&id, &ctx.merchant);
    let events = env.events().all().filter_by_contract(&ctx.contract_id);
    assert!(!client.is_merchant(&id, &ctx.merchant));

    // Spot-check the admin event topics: ("merchant_removed", route_id,
    // merchant).
    let last = events.events().last().unwrap();
    let soroban_sdk::xdr::ContractEventBody::V0(body) = &last.body;
    let topics = &body.topics;
    assert_eq!(topics.len(), 3);
    let expect = |v: Val| soroban_sdk::xdr::ScVal::try_from_val(&env, &v).unwrap();
    assert_eq!(
        topics[0],
        expect(Symbol::new(&env, "merchant_removed").into_val(&env))
    );
    assert_eq!(topics[1], expect(id.clone().into_val(&env)));
    assert_eq!(topics[2], expect(ctx.merchant.clone().into_val(&env)));

    assert_eq!(
        client.try_redeem(
            &id,
            &ctx.visitor,
            &ctx.merchant,
            &PAID,
            &reference(&env, 60)
        ),
        Err(Ok(Error::MerchantNotAllowed))
    );

    // Merchant management requires an existing route.
    assert_eq!(
        client.try_add_merchant(&String::from_str(&env, "no-route"), &ctx.merchant),
        Err(Ok(Error::RouteNotFound))
    );
    assert_eq!(
        client.try_remove_merchant(&String::from_str(&env, "no-route"), &ctx.merchant),
        Err(Ok(Error::RouteNotFound))
    );
}
