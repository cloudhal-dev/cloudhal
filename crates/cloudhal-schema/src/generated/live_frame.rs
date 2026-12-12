//! GENERATED FILE — DO NOT EDIT.
//! Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
#![allow(clippy::all, rustdoc::all, dead_code, unused_imports)]
#![allow(clippy::needless_lifetimes)]
#![allow(clippy::match_single_binding)]
#![allow(clippy::clone_on_copy)]

#[doc = "`Actor`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Actor {
    pub id: Id,
    pub kind: ActorKind,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub name: ::std::option::Option<ActorName>,
}
#[doc = "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly."]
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
pub enum ActorKind {
    #[serde(rename = "human")]
    Human,
    #[serde(rename = "agent")]
    Agent,
    #[serde(rename = "system")]
    System,
}
impl ::std::fmt::Display for ActorKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Human => f.write_str("human"),
            Self::Agent => f.write_str("agent"),
            Self::System => f.write_str("system"),
        }
    }
}
impl ::std::str::FromStr for ActorKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "human" => Ok(Self::Human),
            "agent" => Ok(Self::Agent),
            "system" => Ok(Self::System),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for ActorKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ActorKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`ActorName`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ActorName(::std::string::String);
impl ::std::ops::Deref for ActorName {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<ActorName> for ::std::string::String {
    fn from(value: ActorName) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for ActorName {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for ActorName {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ActorName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for ActorName {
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
#[doc = "How a write reached the server, as the server saw it (RFC-0061): a person's session, the REST API with a key, an MCP client, a scheduled run, or the deployment token. Never client-supplied."]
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
pub enum AuditChannel {
    #[serde(rename = "studio")]
    Studio,
    #[serde(rename = "rest")]
    Rest,
    #[serde(rename = "mcp")]
    Mcp,
    #[serde(rename = "schedule")]
    Schedule,
    #[serde(rename = "cli")]
    Cli,
}
impl ::std::fmt::Display for AuditChannel {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Studio => f.write_str("studio"),
            Self::Rest => f.write_str("rest"),
            Self::Mcp => f.write_str("mcp"),
            Self::Schedule => f.write_str("schedule"),
            Self::Cli => f.write_str("cli"),
        }
    }
}
impl ::std::str::FromStr for AuditChannel {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "studio" => Ok(Self::Studio),
            "rest" => Ok(Self::Rest),
            "mcp" => Ok(Self::Mcp),
            "schedule" => Ok(Self::Schedule),
            "cli" => Ok(Self::Cli),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for AuditChannel {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AuditChannel {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Id(::std::string::String);
impl ::std::ops::Deref for Id {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<Id> for ::std::string::String {
    fn from(value: Id) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for Id {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 48usize {
            return Err("longer than 48 characters".into());
        }
        if value.chars().count() < 8usize {
            return Err("shorter than 8 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[a-z]+_[A-Za-z0-9]{6,32}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z]+_[A-Za-z0-9]{6,32}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for Id {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Id {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for Id {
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
#[doc = "RFC-0058 §3: what someone is doing. People send `viewing`, `editing` and `idle`; the room derives `stalled`; agents' activity comes from the tool they called."]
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
pub enum LiveActivity {
    #[serde(rename = "viewing")]
    Viewing,
    #[serde(rename = "editing")]
    Editing,
    #[serde(rename = "reviewing")]
    Reviewing,
    #[serde(rename = "drafting")]
    Drafting,
    #[serde(rename = "waiting_approval")]
    WaitingApproval,
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "stalled")]
    Stalled,
}
impl ::std::fmt::Display for LiveActivity {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Viewing => f.write_str("viewing"),
            Self::Editing => f.write_str("editing"),
            Self::Reviewing => f.write_str("reviewing"),
            Self::Drafting => f.write_str("drafting"),
            Self::WaitingApproval => f.write_str("waiting_approval"),
            Self::Idle => f.write_str("idle"),
            Self::Stalled => f.write_str("stalled"),
        }
    }
}
impl ::std::str::FromStr for LiveActivity {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "viewing" => Ok(Self::Viewing),
            "editing" => Ok(Self::Editing),
            "reviewing" => Ok(Self::Reviewing),
            "drafting" => Ok(Self::Drafting),
            "waiting_approval" => Ok(Self::WaitingApproval),
            "idle" => Ok(Self::Idle),
            "stalled" => Ok(Self::Stalled),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveActivity {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActivity {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §1: who a live room shows, a person or an agent. Never an email. Signed by the server (an agent's comes from its credential, a person's from the session); clients never supply it. Agents always show their principal, mode and run."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveActor {
    #[doc = "An asset URL for a person's avatar. Never shown for agents, which carry a fixed agent glyph."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub avatar: ::std::option::Option<LiveActorAvatar>,
    #[doc = "The channel (`studio`, `rest`, `mcp`, `schedule`, `cli`), and for MCP the client's name after a space."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub client: ::std::option::Option<LiveActorClient>,
    pub color: LiveActorColor,
    pub id: Id,
    pub kind: ActorKind,
    #[doc = "Agents: the agent mode the policy engine applied (ADR-0015)."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub mode: ::std::option::Option<LiveActorMode>,
    pub name: LiveActorName,
    #[doc = "Agents: the person or automation the agent acts for."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub principal: ::std::option::Option<Actor>,
    #[doc = "Agents: the run the call belongs to (a session run from `open_run`, or an automation's run), so presence can be grouped by run."]
    #[serde(
        rename = "runId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub run_id: ::std::option::Option<LiveActorRunId>,
}
#[doc = "An asset URL for a person's avatar. Never shown for agents, which carry a fixed agent glyph."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveActorAvatar(::std::string::String);
impl ::std::ops::Deref for LiveActorAvatar {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveActorAvatar> for ::std::string::String {
    fn from(value: LiveActorAvatar) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveActorAvatar {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 2048usize {
            return Err("longer than 2048 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorAvatar {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorAvatar {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveActorAvatar {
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
#[doc = "The channel (`studio`, `rest`, `mcp`, `schedule`, `cli`), and for MCP the client's name after a space."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveActorClient(::std::string::String);
impl ::std::ops::Deref for LiveActorClient {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveActorClient> for ::std::string::String {
    fn from(value: LiveActorClient) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveActorClient {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 100usize {
            return Err("longer than 100 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$")
                    .unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorClient {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorClient {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveActorClient {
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
#[doc = "`LiveActorColor`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveActorColor(::std::string::String);
impl ::std::ops::Deref for LiveActorColor {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveActorColor> for ::std::string::String {
    fn from(value: LiveActorColor) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveActorColor {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^#[0-9a-f]{6}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^#[0-9a-f]{6}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorColor {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorColor {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveActorColor {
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
#[doc = "Agents: the agent mode the policy engine applied (ADR-0015)."]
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
pub enum LiveActorMode {
    #[serde(rename = "plan")]
    Plan,
    #[serde(rename = "manual")]
    Manual,
    #[serde(rename = "edits")]
    Edits,
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "bypass")]
    Bypass,
}
impl ::std::fmt::Display for LiveActorMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Plan => f.write_str("plan"),
            Self::Manual => f.write_str("manual"),
            Self::Edits => f.write_str("edits"),
            Self::Auto => f.write_str("auto"),
            Self::Bypass => f.write_str("bypass"),
        }
    }
}
impl ::std::str::FromStr for LiveActorMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "plan" => Ok(Self::Plan),
            "manual" => Ok(Self::Manual),
            "edits" => Ok(Self::Edits),
            "auto" => Ok(Self::Auto),
            "bypass" => Ok(Self::Bypass),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "`LiveActorName`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveActorName(::std::string::String);
impl ::std::ops::Deref for LiveActorName {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveActorName> for ::std::string::String {
    fn from(value: LiveActorName) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveActorName {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$")
                    .unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorName {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveActorName {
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
#[doc = "Agents: the run the call belongs to (a session run from `open_run`, or an automation's run), so presence can be grouped by run."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveActorRunId(::std::string::String);
impl ::std::ops::Deref for LiveActorRunId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveActorRunId> for ::std::string::String {
    fn from(value: LiveActorRunId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveActorRunId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^run_[A-Za-z0-9]{6,32}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^run_[A-Za-z0-9]{6,32}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveActorRunId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveActorRunId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveActorRunId {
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
#[doc = "RFC-0058 §4, §9: a client's batch, unique across reloads (`<clientId>:<session>:<n>`); the room answers a batch id it has seen with the answer it gave."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveBatchId(::std::string::String);
impl ::std::ops::Deref for LiveBatchId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveBatchId> for ::std::string::String {
    fn from(value: LiveBatchId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveBatchId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBatchId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBatchId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveBatchId {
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
#[doc = "A body block's id (RFC-0014 §3)."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveBlockId(::std::string::String);
impl ::std::ops::Deref for LiveBlockId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveBlockId> for ::std::string::String {
    fn from(value: LiveBlockId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveBlockId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^blk_[0-9A-Za-z]{8,24}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^blk_[0-9A-Za-z]{8,24}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBlockId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBlockId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveBlockId {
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
#[doc = "A node's or mark's attributes by name, any JSON each (`blockId` is `null` on a block typed since the last checkpoint)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct LiveBodyAttrs(pub ::serde_json::Map<::std::string::String, ::serde_json::Value>);
impl ::std::ops::Deref for LiveBodyAttrs {
    type Target = ::serde_json::Map<::std::string::String, ::serde_json::Value>;
    fn deref(&self) -> &::serde_json::Map<::std::string::String, ::serde_json::Value> {
        &self.0
    }
}
impl ::std::convert::From<LiveBodyAttrs>
    for ::serde_json::Map<::std::string::String, ::serde_json::Value>
{
    fn from(value: LiveBodyAttrs) -> Self {
        value.0
    }
}
impl ::std::convert::From<::serde_json::Map<::std::string::String, ::serde_json::Value>>
    for LiveBodyAttrs
{
    fn from(value: ::serde_json::Map<::std::string::String, ::serde_json::Value>) -> Self {
        Self(value)
    }
}
#[doc = "RFC-0058 §4: a body as a ProseMirror document (`Node.toJSON()`) in `@cloudhal/core-ts/body-doc`'s schema, its top-level blocks carrying their `blockId`. At most 5,000 top-level blocks (§10: bodies over it stay on REST saves)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveBodyDoc {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub attrs: ::std::option::Option<LiveBodyAttrs>,
    pub content: ::std::vec::Vec<LiveBodyNode>,
    #[serde(rename = "type")]
    pub type_: LiveBodyDocType,
}
#[doc = "`LiveBodyDocType`"]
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
pub enum LiveBodyDocType {
    #[serde(rename = "doc")]
    Doc,
}
impl ::std::fmt::Display for LiveBodyDocType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Doc => f.write_str("doc"),
        }
    }
}
impl ::std::str::FromStr for LiveBodyDocType {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "doc" => Ok(Self::Doc),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveBodyDocType {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBodyDocType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "One ProseMirror mark as `Mark.toJSON()` writes it (`bold`, `link` with its `href`, …)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveBodyMark {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub attrs: ::std::option::Option<LiveBodyAttrs>,
    #[serde(rename = "type")]
    pub type_: LiveBodyTypeName,
}
#[doc = "One ProseMirror node as `Node.toJSON()` writes it: a type, its attributes, its children, its marks, and a text node's `text`. The room checks it against the body's schema when it reads a step (`Step.fromJSON`); this contract checks its shape."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveBodyNode {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub attrs: ::std::option::Option<LiveBodyAttrs>,
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub content: ::std::vec::Vec<LiveBodyNode>,
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub marks: ::std::vec::Vec<LiveBodyMark>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub text: ::std::option::Option<LiveBodyNodeText>,
    #[serde(rename = "type")]
    pub type_: LiveBodyTypeName,
}
#[doc = "`LiveBodyNodeText`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveBodyNodeText(::std::string::String);
impl ::std::ops::Deref for LiveBodyNodeText {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveBodyNodeText> for ::std::string::String {
    fn from(value: LiveBodyNodeText) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveBodyNodeText {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBodyNodeText {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBodyNodeText {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveBodyNodeText {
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
#[doc = "The content a replace step inserts (`Slice.toJSON()`): nodes, and how deep the slice is open at each end. ProseMirror leaves an empty slice out of the step."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveBodySlice {
    pub content: ::std::vec::Vec<LiveBodyNode>,
    #[serde(
        rename = "openEnd",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub open_end: ::std::option::Option<u64>,
    #[serde(
        rename = "openStart",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub open_start: ::std::option::Option<u64>,
}
#[doc = "RFC-0058 §4: one ProseMirror step as `Step.toJSON()` writes it, one variant per `stepType` (prosemirror-transform's registered steps). Positions are offsets in the body at the step's place in its batch. The room reads it with `Step.fromJSON` against the body's schema; one that does not fit answers `resync` (`invalid`)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "stepType", deny_unknown_fields)]
pub enum LiveBodyStep {
    #[doc = "LiveBodyReplaceStep"]
    #[serde(rename = "replace")]
    Replace {
        from: u64,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        slice: ::std::option::Option<LiveBodySlice>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        structure: ::std::option::Option<bool>,
        to: u64,
    },
    #[doc = "LiveBodyReplaceAroundStep"]
    #[serde(rename = "replaceAround")]
    ReplaceAround {
        from: u64,
        #[serde(rename = "gapFrom")]
        gap_from: u64,
        #[serde(rename = "gapTo")]
        gap_to: u64,
        insert: u64,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        slice: ::std::option::Option<LiveBodySlice>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        structure: ::std::option::Option<bool>,
        to: u64,
    },
    #[doc = "LiveBodyAddMarkStep"]
    #[serde(rename = "addMark")]
    AddMark {
        from: u64,
        mark: LiveBodyMark,
        to: u64,
    },
    #[doc = "LiveBodyRemoveMarkStep"]
    #[serde(rename = "removeMark")]
    RemoveMark {
        from: u64,
        mark: LiveBodyMark,
        to: u64,
    },
    #[doc = "LiveBodyAddNodeMarkStep"]
    #[serde(rename = "addNodeMark")]
    AddNodeMark { mark: LiveBodyMark, pos: u64 },
    #[doc = "LiveBodyRemoveNodeMarkStep"]
    #[serde(rename = "removeNodeMark")]
    RemoveNodeMark { mark: LiveBodyMark, pos: u64 },
    #[doc = "LiveBodyAttrStep"]
    #[serde(rename = "attr")]
    Attr {
        attr: LiveBodyStepAttr,
        pos: u64,
        value: ::serde_json::Value,
    },
    #[doc = "LiveBodyDocAttrStep"]
    #[serde(rename = "docAttr")]
    DocAttr {
        attr: LiveBodyStepAttr,
        value: ::serde_json::Value,
    },
}
#[doc = "`LiveBodyStepAttr`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveBodyStepAttr(::std::string::String);
impl ::std::ops::Deref for LiveBodyStepAttr {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveBodyStepAttr> for ::std::string::String {
    fn from(value: LiveBodyStepAttr) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveBodyStepAttr {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 64usize {
            return Err("longer than 64 characters".into());
        }
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBodyStepAttr {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBodyStepAttr {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveBodyStepAttr {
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
#[doc = "A node or mark type of the body's schema (`paragraph`, `bulletList`, `bold`, …)."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveBodyTypeName(::std::string::String);
impl ::std::ops::Deref for LiveBodyTypeName {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveBodyTypeName> for ::std::string::String {
    fn from(value: LiveBodyTypeName) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveBodyTypeName {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[A-Za-z][A-Za-z0-9_]{0,63}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Za-z][A-Za-z0-9_]{0,63}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBodyTypeName {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveBodyTypeName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveBodyTypeName {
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
#[doc = "RFC-0058 §4: a live body's version, prosemirror-collab's: how many steps the room has committed to the body. Dense, unlike a room's `LiveVersion`: a batch based on version `v` whose `n` steps are committed takes the body from `v` to `v + n`, and clients count from it. A room that loads the body from the store without its op log starts a new count, and a client ahead of it resyncs."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct LiveBodyVersion(pub u64);
impl ::std::ops::Deref for LiveBodyVersion {
    type Target = u64;
    fn deref(&self) -> &u64 {
        &self.0
    }
}
impl ::std::convert::From<LiveBodyVersion> for u64 {
    fn from(value: LiveBodyVersion) -> Self {
        value.0
    }
}
impl ::std::convert::From<u64> for LiveBodyVersion {
    fn from(value: u64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for LiveBodyVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for LiveBodyVersion {
    type Err = <u64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
impl ::std::convert::TryFrom<&str> for LiveBodyVersion {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: &str) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<String> for LiveBodyVersion {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: String) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
#[doc = "RFC-0058 §1, §6: a lease on part of a node, held by a person or an agent. Overlap is checked when it is made; soft claims are advisory, exclusive claims refuse other actors' room operations on the scope. It renews on activity and expires at `expiresAt`. `fence` records the node's `rev` and the scope's block hashes at claim time."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveClaim {
    pub actor: LiveActor,
    #[serde(rename = "expiresAt")]
    pub expires_at: Timestamp,
    pub fence: LiveClaimFence,
    pub id: LiveClaimId,
    pub intent: LiveIntent,
    pub mode: LiveClaimMode,
    pub scope: ::std::vec::Vec<LiveLocator>,
    #[doc = "The work item this claim takes, if any (§6a.5)."]
    #[serde(
        rename = "workItem",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub work_item: ::std::option::Option<LiveWorkItemId>,
}
#[doc = "`LiveClaimFence`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveClaimFence {
    #[doc = "The scope's block hashes at claim time, by block id (lower-case hex SHA-256, as `BodyBlock.hash`)."]
    #[serde(
        default,
        skip_serializing_if = ":: std :: collections :: HashMap::is_empty"
    )]
    pub hashes: ::std::collections::HashMap<::std::string::String, LiveClaimFenceHashesValue>,
    pub rev: Revision,
}
#[doc = "`LiveClaimFenceHashesValue`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveClaimFenceHashesValue(::std::string::String);
impl ::std::ops::Deref for LiveClaimFenceHashesValue {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveClaimFenceHashesValue> for ::std::string::String {
    fn from(value: LiveClaimFenceHashesValue) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveClaimFenceHashesValue {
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
impl ::std::convert::TryFrom<&str> for LiveClaimFenceHashesValue {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveClaimFenceHashesValue {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveClaimFenceHashesValue {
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
#[doc = "`LiveClaimFrameMode`"]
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
pub enum LiveClaimFrameMode {
    #[serde(rename = "soft")]
    Soft,
    #[serde(rename = "exclusive")]
    Exclusive,
}
impl ::std::fmt::Display for LiveClaimFrameMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Soft => f.write_str("soft"),
            Self::Exclusive => f.write_str("exclusive"),
        }
    }
}
impl ::std::str::FromStr for LiveClaimFrameMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "soft" => Ok(Self::Soft),
            "exclusive" => Ok(Self::Exclusive),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveClaimFrameMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveClaimFrameMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §1: a claim's id."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveClaimId(::std::string::String);
impl ::std::ops::Deref for LiveClaimId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveClaimId> for ::std::string::String {
    fn from(value: LiveClaimId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveClaimId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^clm_[0-9A-Za-z]{8,24}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^clm_[0-9A-Za-z]{8,24}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveClaimId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveClaimId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveClaimId {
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
#[doc = "`LiveClaimMode`"]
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
pub enum LiveClaimMode {
    #[serde(rename = "soft")]
    Soft,
    #[serde(rename = "exclusive")]
    Exclusive,
}
impl ::std::fmt::Display for LiveClaimMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Soft => f.write_str("soft"),
            Self::Exclusive => f.write_str("exclusive"),
        }
    }
}
impl ::std::str::FromStr for LiveClaimMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "soft" => Ok(Self::Soft),
            "exclusive" => Ok(Self::Exclusive),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveClaimMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveClaimMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §4: the editor instance that sent a batch, chosen by the client."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveClientId(::std::string::String);
impl ::std::ops::Deref for LiveClientId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveClientId> for ::std::string::String {
    fn from(value: LiveClientId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveClientId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^[A-Za-z0-9_-]{1,64}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Za-z0-9_-]{1,64}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveClientId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveClientId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveClientId {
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
#[doc = "A machine-readable code, lower snake case."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveCode(::std::string::String);
impl ::std::ops::Deref for LiveCode {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveCode> for ::std::string::String {
    fn from(value: LiveCode) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveCode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^[a-z][a-z_]{0,63}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z][a-z_]{0,63}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveCode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveCode {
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
#[doc = "`LiveDigestFramePresenceCounts`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveDigestFramePresenceCounts {
    pub agents: u64,
    pub people: u64,
}
#[doc = "RFC-0058 §6: why an `apply` became a proposal: a person occupies (`occupied`) or claims (`claimed`) a target block, the entry's owner is present (`owner_present`), or the run's ops were gathered into one proposal (`run_branch`)."]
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
pub enum LiveDowngradeReason {
    #[serde(rename = "occupied")]
    Occupied,
    #[serde(rename = "claimed")]
    Claimed,
    #[serde(rename = "owner_present")]
    OwnerPresent,
    #[serde(rename = "run_branch")]
    RunBranch,
}
impl ::std::fmt::Display for LiveDowngradeReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Occupied => f.write_str("occupied"),
            Self::Claimed => f.write_str("claimed"),
            Self::OwnerPresent => f.write_str("owner_present"),
            Self::RunBranch => f.write_str("run_branch"),
        }
    }
}
impl ::std::str::FromStr for LiveDowngradeReason {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "occupied" => Ok(Self::Occupied),
            "claimed" => Ok(Self::Claimed),
            "owner_present" => Ok(Self::OwnerPresent),
            "run_branch" => Ok(Self::RunBranch),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveDowngradeReason {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveDowngradeReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §4: a field's new value in a `fieldDelta` (any JSON; `null` when it was cleared), its hash (the next `fieldSet`'s `baseHash`), who set it and when."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveFieldChange {
    pub actor: LiveActor,
    pub at: Timestamp,
    pub field: LiveFieldPath,
    pub hash: LiveValueHash,
    pub value: ::serde_json::Value,
}
#[doc = "RFC-0058 §4: a node's field a live room sets as a whole, last writer wins, named as `LiveLocator.field` names it: `title`, `summary`, `seo.description`, `fields.price`. One to three dot-separated keys, each a field key's shape (lower camel case, at most 40 characters)."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveFieldPath(::std::string::String);
impl ::std::ops::Deref for LiveFieldPath {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveFieldPath> for ::std::string::String {
    fn from(value: LiveFieldPath) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveFieldPath {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[a-z][A-Za-z0-9]{0,39}(?:\\.[a-z][A-Za-z0-9]{0,39}){0,2}$")
                    .unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err ("doesn't match pattern \"^[a-z][A-Za-z0-9]{0,39}(?:\\.[a-z][A-Za-z0-9]{0,39}){0,2}$\"" . into ()) ;
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveFieldPath {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveFieldPath {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveFieldPath {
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
#[doc = "RFC-0058 §2: one frame a live room (a document's WorkspaceRoom or a site's SiteLobby) sends or accepts, on a WebSocket or on the server-sent events and POST fallback. A protocol message: nothing stores it. Phase A's frames: `hello` and `presence` from clients; `welcome`, `presenceDelta`, `notice` and `build` from rooms. Phase B's: `claim`, `release`, `takeover` and `stop` from clients; `claimDelta`, `workDelta`, `digest` and `rejected` from rooms, and `welcome`'s `claims` and `workItems`. Phase C's: `fieldSet` and `patch` from clients; `fieldDelta`, `pagePatched` and `changed` from rooms. Phase D's (live bodies): `steps` from clients, `presence`'s `viewport` and `hello`'s `bodyVersion`; `accepted` and `bodySteps` from rooms, `welcome`'s `body`, and `rejected`'s `batchId` with the `resync` code. Later phases add variants. Every outgoing frame carries the room's `seq`, so a reconnecting client can say what it saw last."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", deny_unknown_fields)]
pub enum LiveFrame {
    #[doc = "LiveHelloFrame\n\nClient → room, first frame on a connection: what it saw last, if it is reconnecting."]
    #[serde(rename = "hello")]
    Hello {
        #[doc = "Phase D (§9): the body version the client holds. The room sends the `bodySteps` committed since, if its log still has them; otherwise `welcome`'s `body` carries the document."]
        #[serde(
            rename = "bodyVersion",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        body_version: ::std::option::Option<LiveBodyVersion>,
        #[serde(
            rename = "lastSeq",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        last_seq: ::std::option::Option<LiveSeq>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        version: ::std::option::Option<LiveVersion>,
    },
    #[doc = "LivePresenceFrame\n\nClient → room: where the person is and what they are doing. Clients send at most 10 per second; the room coalesces. The room fills the actor and the time from the connection, never from the frame. Phase D (§8): `viewport` is the part of the body the person can see, so the room sends them full carets only there."]
    #[serde(rename = "presence")]
    Presence {
        activity: LiveActivity,
        at: LiveLocator,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        viewport: ::std::option::Option<LiveViewport>,
    },
    #[doc = "LiveWelcomeFrame\n\nRoom → client, the answer to `hello`: everyone present now, (phase B) the node's claims and work board, and (phase D) a body room's `body`. A lobby's entries are located at node level only."]
    #[serde(rename = "welcome")]
    Welcome {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        body: ::std::option::Option<LiveWelcomeBody>,
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        claims: ::std::vec::Vec<LiveClaim>,
        presence: ::std::vec::Vec<LivePresence>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        version: ::std::option::Option<LiveVersion>,
        #[doc = "The node's work board (§6a.5): at most 200 items per node."]
        #[serde(
            rename = "workItems",
            default,
            skip_serializing_if = "::std::vec::Vec::is_empty"
        )]
        work_items: ::std::vec::Vec<LiveWorkItem>,
    },
    #[doc = "LivePresenceDeltaFrame\n\nRoom → client: entries that appeared or changed, and actors that left. Batched every 50 ms."]
    #[serde(rename = "presenceDelta")]
    PresenceDelta {
        #[doc = "Entries that ended, by actor and node (a lobby's entries span nodes)."]
        remove: ::std::vec::Vec<LivePresenceKey>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        upsert: ::std::vec::Vec<LivePresence>,
    },
    #[doc = "LiveNoticeFrame\n\nRoom → client: something the client must act on, by code. Phase A's codes: `live_off` (the site turned live off; use REST), `reload` (the editor schema changed), `rejoin` (the join is about to expire), `slow_down` (over a frame limit), `full` (the room or lobby is at its connection cap; poll instead). Phase B's codes are `LiveNotice`'s (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `taken_over`, `claim_expired`, and since B4b `save_refused`) with the same fields, so every `LiveNotice` with `schemaVersion`, `kind` and `seq` added is a notice frame. Phase C adds `LiveNotice`'s `field_moved` (`field`, `value` as any JSON, `hash`, `by`) and `merged_live` (`fields`). Phase D (§4), in a body room: `saved` with `version` (a stored checkpoint holds every step of the body up to it, so *Saved* shows once it covers the client's last own step); `save_refused` with `version` (the store refused the checkpoint at that version; the room keeps its document and tries again) and, when the store named them, `blocks`; and `LiveNotice`'s `recovery_saved` (`rev`, `version`). Since #627, a page room tells its people `LiveNotice`'s `proposal_filed` (`proposalId`, `by`) when it files an agent's write as a page proposal or adds it to the run's branch; listeners never hear it. Later phases add codes."]
    #[serde(rename = "notice")]
    Notice {
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        blocks: ::std::vec::Vec<LiveBlockId>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        by: ::std::option::Option<LiveActor>,
        #[serde(
            rename = "claimId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        claim_id: ::std::option::Option<LiveClaimId>,
        code: LiveNoticeFrameCode,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        dropped: ::std::option::Option<bool>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        field: ::std::option::Option<LiveFieldPath>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        fields: ::std::option::Option<::std::vec::Vec<LiveFieldPath>>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        hash: ::std::option::Option<LiveValueHash>,
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        holders: ::std::vec::Vec<LiveActor>,
        #[serde(
            rename = "proposalId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        proposal_id: ::std::option::Option<Id>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        reason: ::std::option::Option<LiveDowngradeReason>,
        #[serde(
            rename = "retryAfterMs",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        retry_after_ms: ::std::option::Option<i64>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        rev: ::std::option::Option<Revision>,
        #[serde(
            rename = "runId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        run_id: ::std::option::Option<LiveRunId>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        seq: ::std::option::Option<LiveSeq>,
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        seqs: ::std::vec::Vec<::std::num::NonZeroU64>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        value: ::std::option::Option<::serde_json::Value>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        version: ::std::option::Option<LiveBodyVersion>,
    },
    #[doc = "LiveBuildFrame\n\nRoom → client: an RFC-0020 build event (AG-UI `STATE_SNAPSHOT`, `STATE_DELTA`, `CUSTOM`) for the page's Build view, wrapped unchanged."]
    #[serde(rename = "build")]
    Build {
        #[doc = "The build event as RFC-0020 defines it; its `type` names the event."]
        event: ::serde_json::Map<::std::string::String, ::serde_json::Value>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        seq: ::std::option::Option<LiveSeq>,
    },
    #[doc = "LiveClaimFrame\n\nClient → room (phase B): claim part of the node (§6). Overlap is checked now; the answer is a `claimDelta` with the claim, or `rejected` (`claim_conflict`, with the holders). The room fills the actor, the expiry and the fence."]
    #[serde(rename = "claim")]
    Claim {
        intent: LiveIntent,
        mode: LiveClaimFrameMode,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        scope: ::std::vec::Vec<LiveLocator>,
        #[doc = "How long the claim lives without activity, at most 15 minutes."]
        #[serde(rename = "ttlSec")]
        ttl_sec: ::std::num::NonZeroU64,
    },
    #[doc = "LiveReleaseFrame\n\nClient → room (phase B): end one's own claim."]
    #[serde(rename = "release")]
    Release {
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
    },
    #[doc = "LiveTakeoverFrame\n\nClient → room (phase B): an editor or above takes over someone else's claim (§6). The holder's unflushed work is checkpointed first and its principal is told."]
    #[serde(rename = "takeover")]
    Takeover {
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
    },
    #[doc = "LiveStopFrame\n\nClient → room (phase B): Stop an agent run (§6), for the run's principal and editors and above. The run's claims end and its further writes are refused with `run_stopped`."]
    #[serde(rename = "stop")]
    Stop {
        #[serde(rename = "runId")]
        run_id: LiveRunId,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
    },
    #[doc = "LiveFieldSetFrame\n\nClient → room (phase C, §4): set one field (title, summary, SEO, a typed field) to `value` (any JSON; `null` clears it), last writer wins. `baseHash` is the hash of the value the client last saw; when it is stale and someone else changed the field in the last 5 seconds, nothing is set and the room answers `notice {code: \"field_moved\"}` with the current value. The room checks the value (RFC-0041), broadcasts it in a `fieldDelta` and commits it at the next checkpoint."]
    #[serde(rename = "fieldSet")]
    FieldSet {
        #[serde(rename = "baseHash")]
        base_hash: LiveValueHash,
        field: LiveFieldPath,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        value: ::serde_json::Value,
    },
    #[doc = "LivePatchFrame\n\nClient → room (phase C, §4): RFC 6902 operations on a page draft, as `patch_draft` takes them, run through its pipeline (policy, repair, validate) against the room's draft. `rev` is the draft the client based them on. The room answers a `batchId` it has seen with the answer it gave (§9). Committed ops come back to everyone as `pagePatched`; refused ones as `rejected` with the pointer."]
    #[serde(rename = "patch")]
    Patch {
        #[serde(rename = "batchId")]
        batch_id: LiveBatchId,
        #[serde(rename = "clientId")]
        client_id: LiveClientId,
        ops: ::std::vec::Vec<LivePatchOp>,
        rev: Revision,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
    },
    #[doc = "LiveStepsFrame\n\nClient → room (phase D, §4): a batch of ProseMirror steps on the body, made on the body at `version`. One batch is in flight per client; the room rebases a stale batch itself, commits the prefix that maps and passes its checks, and answers with `accepted` (the batch as committed), or `rejected {code: \"resync\"}`. A `batchId` it has answered gets the same answer again (§9). At most 1,000 steps, and the frame at most 256 KiB (§10), measured before it is read: a client with more sends the rest in its next batch."]
    #[serde(rename = "steps")]
    Steps {
        #[serde(rename = "batchId")]
        batch_id: LiveBatchId,
        #[serde(rename = "clientId")]
        client_id: LiveClientId,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        steps: ::std::vec::Vec<LiveBodyStep>,
        version: LiveBodyVersion,
    },
    #[doc = "LiveClaimDeltaFrame\n\nRoom → client (phase B): claims made or changed, and claims that ended, by id."]
    #[serde(rename = "claimDelta")]
    ClaimDelta {
        remove: ::std::vec::Vec<LiveClaimId>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        upsert: ::std::vec::Vec<LiveClaim>,
    },
    #[doc = "LiveWorkDeltaFrame\n\nRoom → client (phase B): work items posted or changed, and items removed, by id (§6a.5)."]
    #[serde(rename = "workDelta")]
    WorkDelta {
        remove: ::std::vec::Vec<LiveWorkItemId>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        upsert: ::std::vec::Vec<LiveWorkItem>,
    },
    #[doc = "LiveDigestFrame\n\nRoom → listening agent (phase B, §6a.6): every second, what changed outside its subscribed scopes: the blocks changed since the last digest and how many are present."]
    #[serde(rename = "digest")]
    Digest {
        #[serde(rename = "changedBlocks")]
        changed_blocks: ::std::vec::Vec<LiveBlockId>,
        #[serde(rename = "presenceCounts")]
        presence_counts: LiveDigestFramePresenceCounts,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
    },
    #[doc = "LiveRejectedFrame\n\nRoom → client (phase B): the client's last operation was refused, by code (`claimed`, `claim_conflict`, `run_stopped`, …), with what it concerned in `issues`. `batchId` names the `patch` or `steps` batch it answers. `resync` (phases C and D): the room cannot take the batch where it stands; nothing of it was applied. For a body batch the issue's code says why: `ahead` (the room does not know `version`), `too_old` (`version` is past its rebase window) or `invalid` (a step does not fit the body's schema). The client sends `hello {bodyVersion}` and resends what it still holds."]
    #[serde(rename = "rejected")]
    Rejected {
        #[serde(
            rename = "batchId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        batch_id: ::std::option::Option<LiveBatchId>,
        code: LiveCode,
        issues: ::std::vec::Vec<LiveIssue>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
    },
    #[doc = "LiveFieldDeltaFrame\n\nRoom → client (phase C, §4): fields set, each with its new value, the value's hash, who set it and when. Batched every 50 ms; a field set twice in a batch appears once, with its last value."]
    #[serde(rename = "fieldDelta")]
    FieldDelta {
        fields: ::std::vec::Vec<LiveFieldChange>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
    },
    #[doc = "LivePagePatchedFrame\n\nRoom → client (phase C, §4): a page patch the room committed, as applied after repairs, and the draft's `rev` it made. `clientId` and `batchId` name the `patch` frame it answers; a patch from an agent's `patch_draft` has none."]
    #[serde(rename = "pagePatched")]
    PagePatched {
        actor: LiveActor,
        #[serde(
            rename = "batchId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        batch_id: ::std::option::Option<LiveBatchId>,
        #[serde(
            rename = "clientId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        client_id: ::std::option::Option<LiveClientId>,
        ops: ::std::vec::Vec<LivePatchOp>,
        rev: Revision,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
    },
    #[doc = "LiveChangedFrame\n\nRoom → client (phase C, §5): a write that did not go through the room (a REST save, an import, `cloudhal push`, a field operation) committed `rev`. `changed` locates what it changed; the room has taken it into its document, and steps or a `fieldDelta` attributed to `actor` follow."]
    #[serde(rename = "changed")]
    Changed {
        actor: LiveActor,
        changed: ::std::vec::Vec<LiveLocator>,
        rev: Revision,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        via: LiveWriteVia,
    },
    #[doc = "LiveAcceptedFrame\n\nRoom → the client that sent a `steps` batch (phase D, §4): the batch as committed. `steps` start at `version` (they take the body to `version` plus their count) and are the batch rebased over what others committed since it was made; the client drops its own steps and takes these in their place, so nothing is applied twice. `refused` steps at the end of the batch were not committed (each step depends on the ones before it), for `code`: `unmappable` (they no longer apply), `schema` or `profile` (a step would break the body's schema or RFC-0014's profile), `too_large` (it would grow the body past its limits), or the code of the room's policy under the sender (`refused` when it gives none). A batch refused whole has no `steps`. Everyone else gets the steps as `bodySteps`."]
    #[serde(rename = "accepted")]
    Accepted {
        #[serde(rename = "batchId")]
        batch_id: LiveBatchId,
        #[serde(rename = "clientId")]
        client_id: LiveClientId,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        code: ::std::option::Option<LiveCode>,
        #[doc = "How many steps at the end of the batch were refused; absent or 0 when none were."]
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        refused: ::std::option::Option<i64>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        steps: ::std::vec::Vec<LiveBodyStep>,
        version: LiveBodyVersion,
    },
    #[doc = "LiveBodyStepsFrame\n\nRoom → client (phase D, §4): steps others committed to the body, starting at `version`, by `actor`: a person's batch (with its `clientId` and `batchId`), an agent's `edit_body` as minimal-range steps, or a write from outside the room (§5, after a `changed`). A client whose version is not `version` has missed steps and sends `hello {bodyVersion}`."]
    #[serde(rename = "bodySteps")]
    BodySteps {
        actor: LiveActor,
        #[serde(
            rename = "batchId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        batch_id: ::std::option::Option<LiveBatchId>,
        #[serde(
            rename = "clientId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        client_id: ::std::option::Option<LiveClientId>,
        #[serde(rename = "schemaVersion")]
        schema_version: SchemaVersion,
        seq: LiveSeq,
        steps: ::std::vec::Vec<LiveBodyStep>,
        version: LiveBodyVersion,
    },
}
#[doc = "RFC-0058 §6: what a claim or work item is for, in a few words (\"Rewriting §3 for tone\"). Shown to people as text, never acted on."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveIntent(::std::string::String);
impl ::std::ops::Deref for LiveIntent {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveIntent> for ::std::string::String {
    fn from(value: LiveIntent) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveIntent {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 280usize {
            return Err("longer than 280 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$")
                    .unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveIntent {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveIntent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveIntent {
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
#[doc = "One thing a `rejected` frame concerns: a block, a JSON Pointer, a field or a claim, and for a conflict the actors holding it."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveIssue {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub block: ::std::option::Option<LiveBlockId>,
    #[serde(
        rename = "claimId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub claim_id: ::std::option::Option<LiveClaimId>,
    pub code: LiveCode,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub field: ::std::option::Option<LiveIssueField>,
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub holders: ::std::vec::Vec<LiveActor>,
    #[doc = "A JSON Pointer inside a section or surface."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub pointer: ::std::option::Option<LiveIssuePointer>,
}
#[doc = "`LiveIssueField`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveIssueField(::std::string::String);
impl ::std::ops::Deref for LiveIssueField {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveIssueField> for ::std::string::String {
    fn from(value: LiveIssueField) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveIssueField {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveIssueField {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveIssueField {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveIssueField {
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
#[doc = "A JSON Pointer inside a section or surface."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveIssuePointer(::std::string::String);
impl ::std::ops::Deref for LiveIssuePointer {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveIssuePointer> for ::std::string::String {
    fn from(value: LiveIssuePointer) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveIssuePointer {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 1024usize {
            return Err("longer than 1024 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveIssuePointer {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveIssuePointer {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveIssuePointer {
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
#[doc = "RFC-0058 §1: where someone is, coarse to fine. `range` offsets are positions in the room's document at the frame's `version`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveLocator {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub block: ::std::option::Option<LiveLocatorBlock>,
    #[doc = "The field: `title`, `summary`, `fields.price`, `body`, `sections`."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub field: ::std::option::Option<LiveLocatorField>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub locale: ::std::option::Option<Locale>,
    pub node: LiveLocatorNode,
    #[doc = "A JSON Pointer inside a section or surface."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub pointer: ::std::option::Option<LiveLocatorPointer>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub range: ::std::option::Option<LiveLocatorRange>,
    #[serde(rename = "siteId")]
    pub site_id: Id,
}
#[doc = "`LiveLocatorBlock`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveLocatorBlock(::std::string::String);
impl ::std::ops::Deref for LiveLocatorBlock {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveLocatorBlock> for ::std::string::String {
    fn from(value: LiveLocatorBlock) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveLocatorBlock {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^blk_[0-9A-Za-z]{8,24}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^blk_[0-9A-Za-z]{8,24}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveLocatorBlock {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveLocatorBlock {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveLocatorBlock {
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
#[doc = "The field: `title`, `summary`, `fields.price`, `body`, `sections`."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveLocatorField(::std::string::String);
impl ::std::ops::Deref for LiveLocatorField {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveLocatorField> for ::std::string::String {
    fn from(value: LiveLocatorField) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveLocatorField {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 200usize {
            return Err("longer than 200 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveLocatorField {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveLocatorField {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveLocatorField {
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
#[doc = "`LiveLocatorNode`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveLocatorNode {
    pub id: Id,
    pub kind: LiveNodeKind,
}
#[doc = "A JSON Pointer inside a section or surface."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveLocatorPointer(::std::string::String);
impl ::std::ops::Deref for LiveLocatorPointer {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveLocatorPointer> for ::std::string::String {
    fn from(value: LiveLocatorPointer) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveLocatorPointer {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 1024usize {
            return Err("longer than 1024 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveLocatorPointer {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveLocatorPointer {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveLocatorPointer {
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
#[doc = "`LiveLocatorRange`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveLocatorRange {
    pub anchor: u64,
    pub head: u64,
}
#[doc = "RFC-0058 §2: the kinds of node a live room serves."]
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
pub enum LiveNodeKind {
    #[serde(rename = "entry")]
    Entry,
    #[serde(rename = "page")]
    Page,
    #[serde(rename = "menu")]
    Menu,
    #[serde(rename = "term")]
    Term,
    #[serde(rename = "site")]
    Site,
}
impl ::std::fmt::Display for LiveNodeKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Entry => f.write_str("entry"),
            Self::Page => f.write_str("page"),
            Self::Menu => f.write_str("menu"),
            Self::Term => f.write_str("term"),
            Self::Site => f.write_str("site"),
        }
    }
}
impl ::std::str::FromStr for LiveNodeKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "entry" => Ok(Self::Entry),
            "page" => Ok(Self::Page),
            "menu" => Ok(Self::Menu),
            "term" => Ok(Self::Term),
            "site" => Ok(Self::Site),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveNodeKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveNodeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §6, §6a: something about a node an agent or a client must act on, by `code`. MCP replies on a live node carry these in `structuredContent.notices[]`; a room sends the same fields in a `notice` frame. Filled by the server only, never agent-written prose."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "code", deny_unknown_fields)]
pub enum LiveNotice {
    #[doc = "LivePreemptedNotice\n\nA person's steps touched blocks inside the agent's claim; that part of the claim ended. Re-read before writing those blocks again."]
    #[serde(rename = "preempted")]
    Preempted {
        blocks: ::std::vec::Vec<LiveBlockId>,
        by: LiveActor,
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
    },
    #[doc = "LiveClaimGrantedNotice\n\nA queued claim (`claim_work {wait: true}`) was granted (§6a.4)."]
    #[serde(rename = "claim_granted")]
    ClaimGranted {
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
    },
    #[doc = "LiveSlowDownNotice\n\nOver a frame limit or the agent's op budget (§6a.7): wait `retryAfterMs` before the next write. Not an error."]
    #[serde(rename = "slow_down")]
    SlowDown {
        #[serde(rename = "retryAfterMs")]
        retry_after_ms: i64,
    },
    #[doc = "LiveDowngradedNotice\n\nAn `apply` became a proposal (§6), for `reason`. `holders` are the people (or the others present) it gave way to."]
    #[serde(rename = "downgraded_to_proposal")]
    DowngradedToProposal {
        holders: ::std::vec::Vec<LiveActor>,
        reason: LiveDowngradeReason,
    },
    #[doc = "LiveRunStoppedNotice\n\nSomeone pressed Stop on the run (§6): its claims ended and its further writes are refused. What it already applied stays for review."]
    #[serde(rename = "run_stopped")]
    RunStopped {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        by: ::std::option::Option<LiveActor>,
        #[serde(rename = "runId")]
        run_id: LiveRunId,
    },
    #[doc = "LiveTakenOverNotice\n\nAn editor or above took over the claim (§6): it ended, and `by` holds its scope now. Sent to the holder and its principal. Re-read before writing that scope again."]
    #[serde(rename = "taken_over")]
    TakenOver {
        by: LiveActor,
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
    },
    #[doc = "LiveClaimExpiredNotice\n\nThe claim expired without activity; a work item it took is `planned` again."]
    #[serde(rename = "claim_expired")]
    ClaimExpired {
        #[serde(rename = "claimId")]
        claim_id: LiveClaimId,
    },
    #[doc = "LiveSaveRefusedNotice\n\nRFC-0058 §4, §6a.3: the room could not save some of the agent's ops (`seqs`, their places in the room's log). `dropped`: an outside write changed what they wrote, so they are gone; read the node again and redo them. Otherwise the store refused the checkpoint and the room keeps them and tries again."]
    #[serde(rename = "save_refused")]
    SaveRefused {
        dropped: bool,
        seqs: ::std::vec::Vec<::std::num::NonZeroU64>,
    },
    #[doc = "LiveFieldMovedNotice\n\nRFC-0058 §4: a `fieldSet`'s `baseHash` was stale and `by` changed the field in the last 5 seconds, so nothing was set. `value` (any JSON, `null` when the field has none) and `hash` are the field's current value and its hash; set it again from them."]
    #[serde(rename = "field_moved")]
    FieldMoved {
        by: LiveActor,
        field: LiveFieldPath,
        hash: LiveValueHash,
        value: ::serde_json::Value,
    },
    #[doc = "LiveMergedLiveNotice\n\nRFC-0058 §5: a write from outside the room changed `fields` that the room had changed too since its last checkpoint. The room's values won for those fields; the write's other changes were taken. Read the node again to see them."]
    #[serde(rename = "merged_live")]
    MergedLive {
        fields: ::std::vec::Vec<LiveFieldPath>,
    },
    #[doc = "LiveRecoverySavedNotice\n\nRFC-0058 §4: the store refused the room's checkpoints of a body for an hour, so the room wrote its document as revision `rev` without validation (a recovery revision), holding every step up to `version`. Nothing was dropped; an editor fixes what validation refuses, or rolls back to an earlier snapshot."]
    #[serde(rename = "recovery_saved")]
    RecoverySaved {
        rev: Revision,
        version: LiveBodyVersion,
    },
    #[doc = "LiveProposalFiledNotice\n\nRFC-0058 §6 (#627): the room filed `by`'s write to its page as page proposal `proposalId`, or added it to the run's branch there. Sent to the people in the room, so their list of the page's proposals is asked again; agents hear `downgraded_to_proposal` in their reply instead."]
    #[serde(rename = "proposal_filed")]
    ProposalFiled {
        by: LiveActor,
        #[serde(rename = "proposalId")]
        proposal_id: Id,
    },
}
#[doc = "`LiveNoticeFrameCode`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveNoticeFrameCode(::std::string::String);
impl ::std::ops::Deref for LiveNoticeFrameCode {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveNoticeFrameCode> for ::std::string::String {
    fn from(value: LiveNoticeFrameCode) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveNoticeFrameCode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| ::regress::Regex::new("^[a-z][a-z_]{0,63}$").unwrap());
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z][a-z_]{0,63}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveNoticeFrameCode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveNoticeFrameCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveNoticeFrameCode {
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
#[doc = "RFC-0058 §6: the notices an MCP reply on a live node carries in `structuredContent.notices[]` (phase B4a)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct LiveNotices(pub ::std::vec::Vec<LiveNotice>);
impl ::std::ops::Deref for LiveNotices {
    type Target = ::std::vec::Vec<LiveNotice>;
    fn deref(&self) -> &::std::vec::Vec<LiveNotice> {
        &self.0
    }
}
impl ::std::convert::From<LiveNotices> for ::std::vec::Vec<LiveNotice> {
    fn from(value: LiveNotices) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::vec::Vec<LiveNotice>> for LiveNotices {
    fn from(value: ::std::vec::Vec<LiveNotice>) -> Self {
        Self(value)
    }
}
#[doc = "RFC 6902: one JSON Patch operation on a page, as `patch_draft` takes it: a JSON Pointer `path` under `/title`, `/sections` or `/seo`, `from` for `move` and `copy`, `value` for `add`, `replace` and `test`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "op", deny_unknown_fields)]
pub enum LivePatchOp {
    #[doc = "LivePatchAdd"]
    #[serde(rename = "add")]
    Add {
        path: LivePointer,
        value: ::serde_json::Value,
    },
    #[doc = "LivePatchRemove"]
    #[serde(rename = "remove")]
    Remove { path: LivePointer },
    #[doc = "LivePatchReplace"]
    #[serde(rename = "replace")]
    Replace {
        path: LivePointer,
        value: ::serde_json::Value,
    },
    #[doc = "LivePatchMove"]
    #[serde(rename = "move")]
    Move {
        from: LivePointer,
        path: LivePointer,
    },
    #[doc = "LivePatchCopy"]
    #[serde(rename = "copy")]
    Copy {
        from: LivePointer,
        path: LivePointer,
    },
    #[doc = "LivePatchTest"]
    #[serde(rename = "test")]
    Test {
        path: LivePointer,
        value: ::serde_json::Value,
    },
}
#[doc = "A JSON Pointer (RFC 6901) into a page."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LivePointer(::std::string::String);
impl ::std::ops::Deref for LivePointer {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LivePointer> for ::std::string::String {
    fn from(value: LivePointer) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LivePointer {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 1024usize {
            return Err("longer than 1024 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LivePointer {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LivePointer {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LivePointer {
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
#[doc = "RFC-0058 §1: one presence entry, one per actor per node. Ephemeral: never stored in D1, snapshots or archives."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LivePresence {
    pub activity: LiveActivity,
    pub actor: LiveActor,
    pub at: LiveLocator,
    pub since: Timestamp,
    #[doc = "For agents, filled by the server from the tool being called (\"edit_body · 3 ops\"); never agent-written prose."]
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub step: ::std::option::Option<LivePresenceStep>,
}
#[doc = "`LivePresenceKey`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LivePresenceKey {
    #[serde(rename = "actorId")]
    pub actor_id: Id,
    pub node: LivePresenceKeyNode,
}
#[doc = "`LivePresenceKeyNode`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LivePresenceKeyNode {
    pub id: Id,
    pub kind: LiveNodeKind,
}
#[doc = "For agents, filled by the server from the tool being called (\"edit_body · 3 ops\"); never agent-written prose."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LivePresenceStep(::std::string::String);
impl ::std::ops::Deref for LivePresenceStep {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LivePresenceStep> for ::std::string::String {
    fn from(value: LivePresenceStep) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LivePresenceStep {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 140usize {
            return Err("longer than 140 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$")
                    .unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LivePresenceStep {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LivePresenceStep {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LivePresenceStep {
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
#[doc = "RFC-0058 §6b.1: an agent run (a session run from `open_run`, or an automation's run)."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveRunId(::std::string::String);
impl ::std::ops::Deref for LiveRunId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveRunId> for ::std::string::String {
    fn from(value: LiveRunId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveRunId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^run_[A-Za-z0-9]{6,32}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^run_[A-Za-z0-9]{6,32}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveRunId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveRunId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveRunId {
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
#[doc = "The room's frame sequence number, increasing per room."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct LiveSeq(pub u64);
impl ::std::ops::Deref for LiveSeq {
    type Target = u64;
    fn deref(&self) -> &u64 {
        &self.0
    }
}
impl ::std::convert::From<LiveSeq> for u64 {
    fn from(value: LiveSeq) -> Self {
        value.0
    }
}
impl ::std::convert::From<u64> for LiveSeq {
    fn from(value: u64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for LiveSeq {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for LiveSeq {
    type Err = <u64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
impl ::std::convert::TryFrom<&str> for LiveSeq {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: &str) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<String> for LiveSeq {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: String) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
#[doc = "RFC-0058 §4, §5: SHA-256 (lower-case hex) of a field value's canonical JSON (`canonicalJson`, absent as `null`)."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveValueHash(::std::string::String);
impl ::std::ops::Deref for LiveValueHash {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveValueHash> for ::std::string::String {
    fn from(value: LiveValueHash) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveValueHash {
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
impl ::std::convert::TryFrom<&str> for LiveValueHash {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveValueHash {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveValueHash {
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
#[doc = "The room's document version (RFC-0058 §4): the op-log `seq` of the commit that made the room's current draft. It only grows, but it is sparse (other ops, such as field sets, take seqs too), so it is not a count of steps: clients compare versions and never count from them."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct LiveVersion(pub u64);
impl ::std::ops::Deref for LiveVersion {
    type Target = u64;
    fn deref(&self) -> &u64 {
        &self.0
    }
}
impl ::std::convert::From<LiveVersion> for u64 {
    fn from(value: LiveVersion) -> Self {
        value.0
    }
}
impl ::std::convert::From<u64> for LiveVersion {
    fn from(value: u64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for LiveVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for LiveVersion {
    type Err = <u64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
impl ::std::convert::TryFrom<&str> for LiveVersion {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: &str) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<String> for LiveVersion {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: String) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
#[doc = "RFC-0058 §8: the top-level blocks of a body a person can see, from the first (`from`) to the last (`to`), by block id. Ids, not indexes: a presence frame carries no version, and an index shifts when someone inserts or removes a block above it while an id stays on its block. A block typed since the last checkpoint has no id yet, so the client names the nearest block with one outside the visible part: the range only grows, and a viewer may get a few carets more, never fewer. A client with no block ids in view leaves it out, and gets every caret."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveViewport {
    pub from: LiveBlockId,
    pub to: LiveBlockId,
}
#[doc = "RFC-0058 §4, §9: a body room's body in `welcome`, at `version`. `doc` comes on a first join, and on a rejoin whose `bodyVersion` the room's log no longer covers: the client loads it and rebases what it has not had confirmed. Without `doc`, the steps since the client's `bodyVersion` follow as `bodySteps`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveWelcomeBody {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub doc: ::std::option::Option<LiveBodyDoc>,
    pub version: LiveBodyVersion,
}
#[doc = "RFC-0058 §6a.5: a planned piece of work on a node, posted by an orchestrator (`plan_work`). Not a lease: taking it opens an ordinary claim (`claimId`, set while `active`). A released claim marks it `done`; an expired one puts it back to `planned`."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LiveWorkItem {
    #[doc = "The claim working on it, while `active`."]
    #[serde(
        rename = "claimId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub claim_id: ::std::option::Option<LiveClaimId>,
    #[serde(rename = "createdBy")]
    pub created_by: LiveActor,
    pub id: LiveWorkItemId,
    pub intent: LiveIntent,
    pub order: u64,
    #[serde(
        rename = "parentId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub parent_id: ::std::option::Option<LiveWorkItemId>,
    pub scope: ::std::vec::Vec<LiveLocator>,
    pub state: LiveWorkItemState,
}
#[doc = "RFC-0058 §1: a work item's id."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct LiveWorkItemId(::std::string::String);
impl ::std::ops::Deref for LiveWorkItemId {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<LiveWorkItemId> for ::std::string::String {
    fn from(value: LiveWorkItemId) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for LiveWorkItemId {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^wki_[0-9A-Za-z]{8,24}$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^wki_[0-9A-Za-z]{8,24}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for LiveWorkItemId {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveWorkItemId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for LiveWorkItemId {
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
#[doc = "`LiveWorkItemState`"]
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
pub enum LiveWorkItemState {
    #[serde(rename = "planned")]
    Planned,
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "abandoned")]
    Abandoned,
}
impl ::std::fmt::Display for LiveWorkItemState {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Planned => f.write_str("planned"),
            Self::Active => f.write_str("active"),
            Self::Done => f.write_str("done"),
            Self::Abandoned => f.write_str("abandoned"),
        }
    }
}
impl ::std::str::FromStr for LiveWorkItemState {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "planned" => Ok(Self::Planned),
            "active" => Ok(Self::Active),
            "done" => Ok(Self::Done),
            "abandoned" => Ok(Self::Abandoned),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveWorkItemState {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveWorkItemState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "RFC-0058 §5: the channel of a write that did not go through the room, from the store's writer (`BodyBlock.via`'s values; never `live`, which is the room's own)."]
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
pub enum LiveWriteVia {
    #[serde(rename = "studio")]
    Studio,
    #[serde(rename = "mcp")]
    Mcp,
    #[serde(rename = "api")]
    Api,
    #[serde(rename = "import")]
    Import,
    #[serde(rename = "ai-command")]
    AiCommand,
    #[serde(rename = "proposal")]
    Proposal,
}
impl ::std::fmt::Display for LiveWriteVia {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Studio => f.write_str("studio"),
            Self::Mcp => f.write_str("mcp"),
            Self::Api => f.write_str("api"),
            Self::Import => f.write_str("import"),
            Self::AiCommand => f.write_str("ai-command"),
            Self::Proposal => f.write_str("proposal"),
        }
    }
}
impl ::std::str::FromStr for LiveWriteVia {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "studio" => Ok(Self::Studio),
            "mcp" => Ok(Self::Mcp),
            "api" => Ok(Self::Api),
            "import" => Ok(Self::Import),
            "ai-command" => Ok(Self::AiCommand),
            "proposal" => Ok(Self::Proposal),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LiveWriteVia {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LiveWriteVia {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
#[doc = "BCP 47 language tag, e.g. en, tr, en-US."]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Locale(::std::string::String);
impl ::std::ops::Deref for Locale {
    type Target = ::std::string::String;
    fn deref(&self) -> &::std::string::String {
        &self.0
    }
}
impl ::std::convert::From<Locale> for ::std::string::String {
    fn from(value: Locale) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for Locale {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> =
            ::std::sync::LazyLock::new(|| {
                ::regress::Regex::new("^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$").unwrap()
            });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<&str> for Locale {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Locale {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl<'de> ::serde::Deserialize<'de> for Locale {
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
#[doc = "Monotonic per-node revision used for optimistic locking (compare-and-swap on write)."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct Revision(pub u64);
impl ::std::ops::Deref for Revision {
    type Target = u64;
    fn deref(&self) -> &u64 {
        &self.0
    }
}
impl ::std::convert::From<Revision> for u64 {
    fn from(value: Revision) -> Self {
        value.0
    }
}
impl ::std::convert::From<u64> for Revision {
    fn from(value: u64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for Revision {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Revision {
    type Err = <u64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
impl ::std::convert::TryFrom<&str> for Revision {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: &str) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<String> for Revision {
    type Error = <u64 as ::std::str::FromStr>::Err;
    fn try_from(value: String) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
#[doc = "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time."]
#[derive(:: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct SchemaVersion(i64);
impl ::std::ops::Deref for SchemaVersion {
    type Target = i64;
    fn deref(&self) -> &i64 {
        &self.0
    }
}
impl ::std::convert::From<SchemaVersion> for i64 {
    fn from(value: SchemaVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for SchemaVersion {
    type Error = self::error::ConversionError;
    fn try_from(value: i64) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl<'de> ::serde::Deserialize<'de> for SchemaVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| <D::Error as ::serde::de::Error>::custom(e.to_string()))
    }
}
#[doc = "RFC 3339 / ISO 8601 instant in UTC."]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(transparent)]
pub struct Timestamp(pub ::chrono::DateTime<::chrono::offset::Utc>);
impl ::std::ops::Deref for Timestamp {
    type Target = ::chrono::DateTime<::chrono::offset::Utc>;
    fn deref(&self) -> &::chrono::DateTime<::chrono::offset::Utc> {
        &self.0
    }
}
impl ::std::convert::From<Timestamp> for ::chrono::DateTime<::chrono::offset::Utc> {
    fn from(value: Timestamp) -> Self {
        value.0
    }
}
impl ::std::convert::From<::chrono::DateTime<::chrono::offset::Utc>> for Timestamp {
    fn from(value: ::chrono::DateTime<::chrono::offset::Utc>) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for Timestamp {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Timestamp {
    type Err = <::chrono::DateTime<::chrono::offset::Utc> as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
impl ::std::convert::TryFrom<&str> for Timestamp {
    type Error = <::chrono::DateTime<::chrono::offset::Utc> as ::std::str::FromStr>::Err;
    fn try_from(value: &str) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<String> for Timestamp {
    type Error = <::chrono::DateTime<::chrono::offset::Utc> as ::std::str::FromStr>::Err;
    fn try_from(value: String) -> ::std::result::Result<Self, Self::Error> {
        value.parse()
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
