from pydantic import BaseModel, ConfigDict, Field, model_validator
from typing import Optional


def _days_to_minutes(model):
    """Estimates are entered in days; minutes stay as the stored unit."""
    if model.sla_duration_days is not None:
        model.sla_duration_minutes = model.sla_duration_days * 1440
    return model


class ComplaintTypeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=50)
    description: str = Field(default="", max_length=4000)
    sla_duration_days: Optional[int] = Field(default=None, gt=0, le=3650)
    sla_duration_minutes: Optional[int] = Field(default=None, gt=0, le=5_256_000)
    directorate_id: int = Field(gt=0)
    inherit_to_children: bool = False

    @model_validator(mode="after")
    def convert(self):
        _days_to_minutes(self)
        if self.sla_duration_minutes is None:
            raise ValueError("المدة التقديرية مطلوبة")
        return self


class ComplaintTypeUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=50)
    description: str = Field(default="", max_length=4000)
    sla_duration_days: Optional[int] = Field(default=None, gt=0, le=3650)
    sla_duration_minutes: Optional[int] = Field(default=None, gt=0, le=5_256_000)
    is_active: bool = True
    directorate_id: Optional[int] = Field(default=None, gt=0)
    inherit_to_children: Optional[bool] = None

    @model_validator(mode="after")
    def convert(self):
        return _days_to_minutes(self)


class DirectoratePolicyUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allow_type_creation: bool
    allow_employee_creation: bool