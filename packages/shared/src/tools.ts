// Function tools the voice agent can call. Sent to Vapi inside the transient assistant;
// executed by apps/api/src/tools.ts. Emergencies are escalated by the backend automatically
// when a maintenance request is logged with urgency "emergency", so the model can't forget.

export interface ToolDefinition {
  type: "function";
  function: {
    name: ToolName;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required: string[];
    };
  };
}

export const TOOL_NAMES = [
  "search_properties",
  "get_property_details",
  "check_viewing_availability",
  "book_viewing",
  "search_knowledge_base",
  "log_maintenance_request",
  "capture_landlord_lead",
  "take_message",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_properties",
      description:
        "Search this agency's available properties to rent or to buy. Use when a caller describes what they want. Set listing_type from whether they want to rent or buy.",
      parameters: {
        type: "object",
        properties: {
          listing_type: { type: "string", enum: ["rent", "sale"], description: "rent = to let, sale = for sale (buyers)" },
          area: { type: "string", description: "Area or postcode, e.g. 'Islington', 'N1', 'Highbury'" },
          max_rent_pcm: { type: "number", description: "Rentals: maximum monthly rent in GBP" },
          min_price: { type: "number", description: "Sales: minimum price in GBP" },
          max_price: { type: "number", description: "Sales: maximum price in GBP" },
          min_bedrooms: { type: "integer", description: "Minimum bedrooms (0 = studio)" },
          move_in_by: { type: "string", description: "Rentals: latest move-in date, YYYY-MM-DD" },
          pets: { type: "boolean", description: "Rentals: true if the applicant has a pet" },
          furnished: { type: "string", enum: ["furnished", "unfurnished", "either"], description: "Rentals only" },
        },
        required: ["listing_type"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_property_details",
      description:
        "Get full details of one property by its reference or by part of its address. Returns rent, deposits, availability, furnishing, council tax band, EPC and pet policy.",
      parameters: {
        type: "object",
        properties: {
          property_ref: { type: "string", description: "Property reference, e.g. 'HW-1023'" },
          address_hint: { type: "string", description: "Part of the address if the caller doesn't know the reference, e.g. 'Mildmay Grove'" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "check_viewing_availability",
      description: "Get open viewing slots for a property on or after a preferred date.",
      parameters: {
        type: "object",
        properties: {
          property_ref: { type: "string" },
          preferred_date: { type: "string", description: "YYYY-MM-DD" },
          time_of_day: { type: "string", enum: ["morning", "afternoon", "evening", "any"] },
        },
        required: ["property_ref"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "book_viewing",
      description:
        "Book a viewing slot (and text a confirmation when texting is available). Only call after the applicant has confirmed the slot and their details. Use the returned say text.",
      parameters: {
        type: "object",
        properties: {
          property_ref: { type: "string" },
          slot_start: { type: "string", description: "The slot_start value returned by check_viewing_availability" },
          full_name: { type: "string" },
          mobile: { type: "string", description: "Contact number: the caller ID if the caller said it's the best number, otherwise the number they gave. Never invent one." },
          mobile_confirmed: { type: "boolean", description: "True only after you read the number back and the caller confirmed it's the best number to contact them on" },
          email: { type: "string", description: "Exactly as the caller confirmed it after you spelled it back" },
          email_confirmed: { type: "boolean", description: "True only if you spelled the email back letter by letter and the caller said it's right" },
          email_declined: { type: "boolean", description: "True if you asked for an email and the caller didn't want to give one" },
          notes: { type: "string", description: "Rentals: move date, pets, who is moving in. Anything the negotiator should know" },
          mortgage_in_principle: { type: "boolean", description: "Buyers only: true if they have a mortgage agreement in principle, false if not yet" },
          cash_buyer: { type: "boolean", description: "Buyers only: true if buying without a mortgage" },
          property_to_sell: { type: "string", enum: ["nothing_to_sell", "on_market", "under_offer", "not_yet_on_market"], description: "Buyers only: whether they have a property to sell first" },
          first_time_buyer: { type: "boolean", description: "Buyers only" },
        },
        required: ["property_ref", "slot_start", "full_name", "mobile", "mobile_confirmed"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_knowledge_base",
      description:
        "Search the agency's knowledge base: office details, fees and deposits, application and referencing, tenancy rules, rent payment, notice, complaints, maintenance process. For general questions, never a caller's own account.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "The caller's question in plain English" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "log_maintenance_request",
      description:
        "Log a tenant repair request with its triaged urgency. Always call this for repairs. If urgency is 'emergency' the on-call property manager is alerted automatically by text and phone call.",
      parameters: {
        type: "object",
        properties: {
          tenant_name: { type: "string" },
          mobile: { type: "string", description: "Contact number: the caller ID if the caller said it's the best number, otherwise the number they gave. Never invent one." },
          mobile_confirmed: { type: "boolean", description: "True only after you read the number back and the caller confirmed it's the best number to contact them on" },
          property_address: { type: "string" },
          category: {
            type: "string",
            enum: ["gas", "water_leak", "heating_hot_water", "electrical", "security", "drainage_toilet", "appliance", "damp_mould", "structural", "other"],
          },
          description: { type: "string", description: "What's wrong and when it started, in the tenant's words" },
          urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
          vulnerable_occupants: { type: "boolean" },
          access_notes: { type: "string", description: "Whether a contractor can let themselves in, best times, pets in the property" },
        },
        required: ["tenant_name", "mobile", "property_address", "category", "description", "urgency"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "capture_landlord_lead",
      description: "Record a landlord enquiry about a valuation or letting/managing their property, and alert the lettings manager.",
      parameters: {
        type: "object",
        properties: {
          full_name: { type: "string" },
          mobile: { type: "string", description: "Contact number: the caller ID if the caller said it's the best number, otherwise the number they gave. Never invent one." },
          mobile_confirmed: { type: "boolean", description: "True only after you read the number back and the caller confirmed it's the best number to contact them on" },
          email: { type: "string", description: "Exactly as the caller confirmed it after you spelled it back" },
          email_confirmed: { type: "boolean", description: "True only if you spelled the email back and the caller said it's right" },
          property_address: { type: "string" },
          bedrooms: { type: "integer" },
          available_from: { type: "string", description: "YYYY-MM-DD or free text" },
          service_interest: { type: "string", enum: ["let_only", "rent_collection", "full_management", "unsure"] },
          notes: { type: "string" },
        },
        required: ["full_name", "mobile", "property_address", "mobile_confirmed"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "take_message",
      description:
        "Take a message for a team member or team (also used to register a new applicant when nothing matches). It is texted to the agency straight away.",
      parameters: {
        type: "object",
        properties: {
          for_team: { type: "string", description: "Person or team, e.g. 'property management', 'lettings', 'sales', 'accounts'" },
          caller_name: { type: "string" },
          mobile: { type: "string", description: "Contact number: the caller ID if the caller said it's the best number, otherwise the number they gave. Never invent one." },
          mobile_confirmed: { type: "boolean", description: "True only after you read the number back and the caller confirmed it's the best number to contact them on" },
          caller_type: { type: "string", enum: ["applicant", "buyer", "seller", "tenant", "landlord", "other"] },
          message: { type: "string" },
          priority: { type: "string", enum: ["high", "normal"] },
        },
        required: ["for_team", "caller_name", "mobile", "message", "mobile_confirmed"],
      },
    },
  },
];
