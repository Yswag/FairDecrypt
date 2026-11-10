// The sign package's public surface — the only thing outside `lib/sign` should import.
//
//   identity     — RSA keys, and reading a key back out of a certificate to see whether it is ours.
//   profile      — reading a provisioning profile and the entitlements it grants.
//   signing      — sign a bundle (or one Mach-O) in place, given a profile and a key.
//   verification — check a Mach-O's signature against the pages it covers.
//
// Everything else in this directory is implementation: the DER and Mach-O readers, the blob writer,
// the CMS builder, the resource-envelope rules, requirements, and attaching a signature to a file.
//
// `Bytes` comes from `lib/util/bytes` and `PlistDict` from `lib/util/plist`; util is a toolbox of
// small entry points, so those are imported by name rather than re-exported here.

// --- identity -------------------------------------------------------------------------------

export { generateRsaKeyJwk, keyFromJwk } from "./rsa"
export type { RsaJwk, RsaKey, RsaPrivateKey } from "./rsa"
export { certificatePublicKey } from "./asn1"
export type { RsaPublicKey } from "./asn1"

// --- profile --------------------------------------------------------------------------------

export { parseProvisioningProfile, entitlementsFor, ProvisioningError } from "./provisioning"
export type { ProvisioningProfile } from "./provisioning"

// --- signing --------------------------------------------------------------------------------

export { BundleError, inspectBundle, signBundle, signExecutable, OPAQUE_PAYLOAD } from "./bundle"
export type {
  BundleLayout, SignBundleOptions, SignExecutableOptions, SignedBundle,
} from "./bundle"
export type { ResourceEntry } from "./coderesources"

// --- verification ---------------------------------------------------------------------------

export { verifyMachOSignature } from "./signature"
export type { PageHashResult, SpecialSlotResult, VerificationReport } from "./signature"
