//! GENERATED FILE — DO NOT EDIT.
//! Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
#![allow(clippy::all, rustdoc::all, dead_code, unused_imports)]
#![allow(clippy::needless_lifetimes)]
#![allow(clippy::match_single_binding)]
#![allow(clippy::clone_on_copy)]

#[doc = "RFC-0051 §3: the catalog a site Worker renders, served by `GET /__cloudhal/catalog`: the catalog version, the primitives it draws and those its theme omits, and the theme's own block types as data. The admin checks each block with `checkBlockType` when it arrives and builds the binding's block registry from them. Not a graph node: no `rev`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CatalogManifest {
    #[doc = "The theme's block types (RFC-0015 §6), each as full `BlockType` data. Built-ins are not listed: every renderer of this catalog version has them."]
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub blocks: ::std::vec::Vec<CatalogManifestBlock>,
    #[serde(rename = "catalogVersion")]
    pub catalog_version: CatalogVersion,
    #[doc = "Lower-case hex SHA-256 of the manifest's canonical JSON without `hash`; `/__cloudhal/features` reports it as `catalog.hash`."]
    pub hash: CatalogManifestHash,
    #[doc = "Primitives the theme does not render (RFC-0018 `catalog`)."]
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub omit: ::std::vec::Vec<CatalogManifestOmitItem>,
    #[doc = "The built-in primitives this renderer draws, by name (PascalCase)."]
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub primitives: ::std::vec::Vec<CatalogManifestPrimitivesItem>,
    #[serde(rename = "schemaVersion")]
    pub schema_version: CatalogManifestSchemaVersion,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub theme: ::std::option::Option<CatalogManifestTheme>,
}
#[doc = "`CatalogManifestBlock`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CatalogManifestBlock {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub category: ::std::option::Option<CatalogManifestBlockCategory>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub content: ::std::option::Option<CatalogManifestBlockContent>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub description: ::std::option::Option<CatalogText>,
    #[doc = "`{ props, markdown? }`, checked against `props` by `checkBlockType`."]
    #[serde(default, skip_serializing_if = "::serde_json::Map::is_empty")]
    pub example: ::serde_json::Map<::std::string::String, ::serde_json::Value>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub icon: ::std::option::Option<CatalogManifestBlockIcon>,
    pub name: CatalogManifestBlockName,
    #[doc = "RFC-0050 §7: the hero surface a section block paints under a transparent header."]
    #[serde(
        rename = "overlaysHeader",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub overlays_header: ::std::option::Option<CatalogManifestBlockOverlaysHeader>,
    #[doc = "The RFC-0015 props schema (a JSON Schema subset), checked by `checkBlockType`, not by this contract."]
    pub props: ::serde_json::Map<::std::string::String, ::serde_json::Value>,
    pub stability: CatalogManifestBlockStability,
    pub title: CatalogText,
    #[serde(rename = "where")]
    pub where_: ::std::vec::Vec<CatalogManifestBlockWhereItem>,
}
#[doc = "`CatalogManifestBlockCategory`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CatalogManifestBlockCategory {
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "media")]
    Media,
    #[serde(rename = "layout")]
    Layout,
    #[serde(rename = "data")]
    Data,
}
impl ::std::fmt::Display for CatalogManifestBlockCategory {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Text => f.write_str("text"),
            Self::Media => f.write_str("media"),
            Self::Layout => f.write_str("layout"),
            Self::Data => f.write_str("data"),
        }
    }
}
impl ::std::str::FromStr for CatalogManifestBlockCategory {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "text" => Ok(Self::Text),
            "media" => Ok(Self::Media),
            "layout" => Ok(Self::Layout),
            "data" => Ok(Self::Data),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockCategory {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockCategory {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`CatalogManifestBlockContent`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CatalogManifestBlockContent {
    #[serde(rename = "markdown")]
    Markdown,
    #[serde(rename = "none")]
    None,
}
impl ::std::fmt::Display for CatalogManifestBlockContent {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Markdown => f.write_str("markdown"),
            Self::None => f.write_str("none"),
        }
    }
}
impl ::std::str::FromStr for CatalogManifestBlockContent {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "markdown" => Ok(Self::Markdown),
            "none" => Ok(Self::None),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockContent {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockContent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`CatalogManifestBlockIcon`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestBlockIcon(::std::string::String);
impl ::std::ops::Deref for CatalogManifestBlockIcon {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestBlockIcon> for ::std::string::String {
    fn from(value: CatalogManifestBlockIcon) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestBlockIcon {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 100usize {
            return Err("longer than 100 characters".into());
        }
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockIcon {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockIcon {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestBlockIcon {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "`CatalogManifestBlockName`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestBlockName(::std::string::String);
impl ::std::ops::Deref for CatalogManifestBlockName {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestBlockName> for ::std::string::String {
    fn from(value: CatalogManifestBlockName) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestBlockName {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^[a-z][a-z0-9-]{1,40}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z][a-z0-9-]{1,40}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockName {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestBlockName {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "RFC-0050 §7: the hero surface a section block paints under a transparent header."]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CatalogManifestBlockOverlaysHeader {
    #[serde(rename = "inverse")]
    Inverse,
    #[serde(rename = "brand")]
    Brand,
    #[serde(rename = "accent")]
    Accent,
    #[serde(rename = "gradient")]
    Gradient,
}
impl ::std::fmt::Display for CatalogManifestBlockOverlaysHeader {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Inverse => f.write_str("inverse"),
            Self::Brand => f.write_str("brand"),
            Self::Accent => f.write_str("accent"),
            Self::Gradient => f.write_str("gradient"),
        }
    }
}
impl ::std::str::FromStr for CatalogManifestBlockOverlaysHeader {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inverse" => Ok(Self::Inverse),
            "brand" => Ok(Self::Brand),
            "accent" => Ok(Self::Accent),
            "gradient" => Ok(Self::Gradient),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockOverlaysHeader {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockOverlaysHeader {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`CatalogManifestBlockStability`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CatalogManifestBlockStability {
    #[serde(rename = "stable")]
    Stable,
    #[serde(rename = "experimental")]
    Experimental,
    #[serde(rename = "deprecated")]
    Deprecated,
}
impl ::std::fmt::Display for CatalogManifestBlockStability {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Stable => f.write_str("stable"),
            Self::Experimental => f.write_str("experimental"),
            Self::Deprecated => f.write_str("deprecated"),
        }
    }
}
impl ::std::str::FromStr for CatalogManifestBlockStability {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "stable" => Ok(Self::Stable),
            "experimental" => Ok(Self::Experimental),
            "deprecated" => Ok(Self::Deprecated),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockStability {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockStability {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`CatalogManifestBlockWhereItem`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CatalogManifestBlockWhereItem {
    #[serde(rename = "section")]
    Section,
    #[serde(rename = "body")]
    Body,
}
impl ::std::fmt::Display for CatalogManifestBlockWhereItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Section => f.write_str("section"),
            Self::Body => f.write_str("body"),
        }
    }
}
impl ::std::str::FromStr for CatalogManifestBlockWhereItem {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "section" => Ok(Self::Section),
            "body" => Ok(Self::Body),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestBlockWhereItem {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestBlockWhereItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "Lower-case hex SHA-256 of the manifest's canonical JSON without `hash`; `/__cloudhal/features` reports it as `catalog.hash`."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestHash(::std::string::String);
impl ::std::ops::Deref for CatalogManifestHash {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestHash> for ::std::string::String {
    fn from(value: CatalogManifestHash) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestHash {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^[0-9a-f]{64}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-9a-f]{64}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestHash {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestHash {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestHash {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "`CatalogManifestOmitItem`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestOmitItem(::std::string::String);
impl ::std::ops::Deref for CatalogManifestOmitItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestOmitItem> for ::std::string::String {
    fn from(value: CatalogManifestOmitItem) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestOmitItem {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[A-Z][A-Za-z0-9]{0,63}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Z][A-Za-z0-9]{0,63}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestOmitItem {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestOmitItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestOmitItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "`CatalogManifestPrimitivesItem`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestPrimitivesItem(::std::string::String);
impl ::std::ops::Deref for CatalogManifestPrimitivesItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestPrimitivesItem> for ::std::string::String {
    fn from(value: CatalogManifestPrimitivesItem) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestPrimitivesItem {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[A-Z][A-Za-z0-9]{0,63}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Z][A-Za-z0-9]{0,63}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestPrimitivesItem {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestPrimitivesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestPrimitivesItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "`CatalogManifestSchemaVersion`"]
#[derive(:: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct CatalogManifestSchemaVersion(i64);
impl ::std::ops::Deref for CatalogManifestSchemaVersion {
    type Target = i64;
    fn deref(&self) -> &i64 {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestSchemaVersion> for i64 {
    fn from(value: CatalogManifestSchemaVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for CatalogManifestSchemaVersion {
    type Error = self::error::ConversionError;
    fn try_from(value: i64) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestSchemaVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| <D::Error as ::serde::de::Error>::custom(e.to_string()))
    }
}
#[doc = "`CatalogManifestTheme`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CatalogManifestTheme {
    pub name: CatalogManifestThemeName,
}
#[doc = "`CatalogManifestThemeName`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogManifestThemeName(::std::string::String);
impl ::std::ops::Deref for CatalogManifestThemeName {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogManifestThemeName> for ::std::string::String {
    fn from(value: CatalogManifestThemeName) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogManifestThemeName {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 100usize {
            return Err("longer than 100 characters".into());
        }
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogManifestThemeName {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogManifestThemeName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogManifestThemeName {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "A block's words, one per UI locale (`en` required, which `checkBlockType` checks). A block type's plain string arrives as `{ \"en\": … }`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct CatalogText(
    pub ::std::collections::HashMap<::std::string::String, ::std::string::String>,
);
impl ::std::ops::Deref for CatalogText {
    type Target = ::std::collections::HashMap<::std::string::String, ::std::string::String>;
    fn deref(&self) -> &::std::collections::HashMap<::std::string::String, ::std::string::String> {
        &self.0
    }
}
impl ::std::convert::From<CatalogText>
    for ::std::collections::HashMap<::std::string::String, ::std::string::String>
{
    fn from(value: CatalogText) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::collections::HashMap<::std::string::String, ::std::string::String>>
    for CatalogText
{
    fn from(
        value: ::std::collections::HashMap<::std::string::String, ::std::string::String>,
    ) -> Self {
        Self(value)
    }
}
#[doc = "RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CatalogVersion(::std::string::String);
impl ::std::ops::Deref for CatalogVersion {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<CatalogVersion> for ::std::string::String {
    fn from(value: CatalogVersion) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CatalogVersion {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for CatalogVersion {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CatalogVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for CatalogVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::string::String::deserialize(deserializer)?
            .parse()
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = " Error types."]
pub mod error {
    #[doc = r" Error from a `TryFrom` or `FromStr` implementation."]
    pub struct ConversionError(::std::borrow::Cow<'static, str>);
    impl ::std::error::Error for ConversionError {}
    impl ::std::fmt::Display for ConversionError {
        fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Display::fmt(&self.0, f)
        }
    }
    impl ::std::fmt::Debug for ConversionError {
        fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Debug::fmt(&self.0, f)
        }
    }
    impl From<&'static str> for ConversionError {
        fn from(value: &'static str) -> Self {
            Self(value.into())
        }
    }
    impl From<String> for ConversionError {
        fn from(value: String) -> Self {
            Self(value.into())
        }
    }
}
