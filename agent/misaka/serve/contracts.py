"""Public, versioned wire shapes shared with the desktop and browser clients."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt

Identifier = Annotated[str, Field(min_length=1, max_length=256)]
API_MAJOR = 1


class WireModel(BaseModel):
    """Serialize only the declared, public fields. Readers tolerate additions."""

    model_config = ConfigDict(strict=True, extra="ignore")


class Hello(WireModel):
    apiMajors: list[PositiveInt] = Field(min_length=1)
    serverInstanceId: Identifier
    agentVersion: str
    capabilities: list[str]


class Message(WireModel):
    role: Literal["user", "assistant"]
    text: str
    sourceIds: list[Identifier] = Field(default_factory=list)


class Snapshot(WireModel):
    id: Identifier
    workspaceId: Identifier
    ownerInstanceId: Identifier
    revision: int = Field(ge=0)
    title: str
    state: Literal["idle", "working", "error", "paused"]
    allowedActions: list[str]
    messages: list[Message]
    preview: str = ""
    error: str = ""


class Receipt(WireModel):
    requestId: Identifier
    status: Literal["accepted", "completed", "rejected", "unknown"]


class Option(WireModel):
    label: str
    description: str


class Question(WireModel):
    header: str
    question: str
    options: list[Option]
    multiSelect: bool


class Interaction(WireModel):
    id: Identifier
    sessionId: Identifier
    workspaceId: Identifier
    ownerInstanceId: Identifier
    revision: int = Field(ge=0)
    kind: Literal["question", "projectTrust"]
    questions: list[Question]
    expiresAt: str


class Change(WireModel):
    serverInstanceId: Identifier
    workspaceId: Identifier
    sequence: int = Field(ge=0)
    kind: str
    objectId: str
